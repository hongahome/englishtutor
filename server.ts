import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = 3000;
const MODEL_NAME = 'gemini-4-hydrogen';
const TTS_MODEL_NAME = 'gemini-3.8-flash-lite-tts';
const TRANSCRIBE_MODEL_NAME = 'gemini-3.5-transcribe';

// Module-scope shared clients (ttsAi uses v1beta required for speechMetadata & speechConfig)
let sharedAi: GoogleGenAI | null = null;
let sharedTtsAi: GoogleGenAI | null = null;

function getAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('伺服器尚未設定 GEMINI_API_KEY，請確認環境變數設定。');
  }
  if (!sharedAi) {
    sharedAi = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return sharedAi;
}

function getTtsAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('伺服器尚未設定 GEMINI_API_KEY，請確認環境變數設定。');
  }
  if (!sharedTtsAi) {
    sharedTtsAi = new GoogleGenAI({
      apiKey,
      apiVersion: 'v1beta',
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return sharedTtsAi;
}

type DifficultyKey = 'foundation' | 'bridge' | 'challenge';

const DIFFICULTY_GUIDANCE: Record<DifficultyKey, string> = {
  foundation:
    '【難度：基礎打底】僅使用台灣國中小最核心的 1200 字單字與超好懂的生活短句（每句不超過 8–10 個單字），避免複雜子句與冷僻字，語氣像超溫柔的朋友在聊天。',
  bridge:
    '【難度：高一銜接】使用台灣高一生活實用字彙與老外天天在講的口語縮寫（像 I\'m, don\'t, kinda, super），每句不超過 12 個單字，聽起來像好朋友私訊聊天一樣自然。',
  challenge:
    '【難度：進階挑戰】使用道地美式口語表達、自然反應語與高一～高二核心字彙，仍嚴格維持短句好讀（每句不超過 12 個單字），絕不寫長篇大論或課本八股文。',
};

const vocabItemSchema = {
  type: Type.OBJECT,
  properties: {
    word: {
      type: Type.STRING,
      description: 'Core English word or short useful phrase (lowercase unless proper noun).',
    },
    kkOrPhonetic: {
      type: Type.STRING,
      description: 'Pronunciation guide like /ˈæv.ə.rɪdʒ/ or KK phonetic.',
    },
    pos: {
      type: Type.STRING,
      description: 'Part of speech abbreviation such as n., v., adj., adv., phr.',
    },
    meaning: {
      type: Type.STRING,
      description: 'Clear Traditional Chinese (Taiwan) meaning, concise.',
    },
    example: {
      type: Type.STRING,
      description: 'One short, natural English example sentence (under 10 words).',
    },
  },
  required: ['word', 'kkOrPhonetic', 'pos', 'meaning', 'example'],
};

function parseJsonResponse<T>(rawText: string | undefined): T {
  if (!rawText) {
    throw new Error('AI 沒有回傳內容，請稍後再試一次。');
  }
  const cleaned = rawText
    .trim()
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/```$/i, '')
    .trim();
  return JSON.parse(cleaned) as T;
}

function formatApiError(err: unknown): { status: number; message: string } {
  const msg = err instanceof Error ? err.message : String(err);
  if (msg.includes('API_KEY_INVALID') || msg.includes('PERMISSION_DENIED') || msg.includes('403')) {
    return {
      status: 403,
      message: 'API 金鑰權限不足或無效，請檢查 Settings > Secrets 中的 GEMINI_API_KEY 設定。',
    };
  }
  if (msg.includes('RESOURCE_EXHAUSTED') || msg.includes('429')) {
    return {
      status: 429,
      message: '目前 AI 請求次數已達上限，請稍候幾秒後再試一次。',
    };
  }
  if (msg.includes('GEMINI_API_KEY')) {
    return { status: 500, message: msg };
  }
  return {
    status: 500,
    message: `AI 私教暫時連線異常：${msg}`,
  };
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '20mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  // Serve standalone single-file HTML (for GitHub Pages static deployment & desktop browsers)
  app.get('/ai_english_tutor_ipad.html', (req, res) => {
    const filePath = path.resolve(__dirname, 'public', 'ai_english_tutor_ipad.html');
    if (!fs.existsSync(filePath)) {
      res.status(404).send('Standalone HTML file not found.');
      return;
    }
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    if (req.query.download === '1') {
      res.setHeader('Content-Disposition', 'attachment; filename="ai_english_tutor_ipad.html"');
    }
    res.sendFile(filePath);
  });

  // Direct download as ready-to-upload GitHub Pages index.html (zero backend, zero Cookie check)
  app.get('/api/github-index.html', (_req, res) => {
    const filePath = path.resolve(__dirname, 'public', 'ai_english_tutor_ipad.html');
    if (!fs.existsSync(filePath)) {
      res.status(404).send('Standalone HTML file not found.');
      return;
    }
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="index.html"');
    res.setHeader('Cache-Control', 'no-store');
    res.sendFile(filePath);
  });

  // Generate native Apple iPad Web Clip Configuration Profile (.mobileconfig)
  // Supports custom HTTPS URLs (including GitHub Pages subpaths like https://user.github.io/repo/)
  app.get('/api/ipad-profile.mobileconfig', (req, res) => {
    const rawTarget =
      typeof req.query.url === 'string' && req.query.url.trim()
        ? req.query.url.trim()
        : typeof req.query.origin === 'string'
        ? req.query.origin.trim()
        : '';

    let appUrl = '';
    if (rawTarget) {
      try {
        const parsed = new URL(rawTarget);
        if (parsed.protocol === 'https:' && parsed.hostname) {
          appUrl = parsed.toString();
        }
      } catch {
        // Ignore invalid custom URL and fall back below
      }
    }

    if (!appUrl) {
      if (process.env.APP_URL && /^https?:\/\//i.test(process.env.APP_URL)) {
        appUrl = process.env.APP_URL.replace(/\/$/, '') + '/';
      } else {
        const proto = req.get('x-forwarded-proto') || req.protocol || 'https';
        const host = req.get('x-forwarded-host') || req.get('host') || 'localhost:3000';
        appUrl = `${proto}://${host}/`;
      }
    }

    const escapeXml = (s: string) =>
      s
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&apos;');

    let iconBase64 = '';
    const iconPath = path.resolve(__dirname, 'public', 'apple-touch-icon.png');
    if (fs.existsSync(iconPath)) {
      iconBase64 = fs.readFileSync(iconPath).toString('base64');
    }

    const iconXml = iconBase64
      ? `\n      <key>Icon</key>\n      <data>${iconBase64}</data>`
      : '';

    const mobileconfig = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>PayloadContent</key>
  <array>
    <dict>
      <key>FullScreen</key>
      <true/>
      <key>IsRemovable</key>
      <true/>
      <key>Label</key>
      <string>AI 英語私教</string>
      <key>PayloadDescription</key>
      <string>在 iPad 主畫面建立全螢幕 AI 英語隨身私教 App 圖示</string>
      <key>PayloadDisplayName</key>
      <string>AI 英語私教</string>
      <key>PayloadIdentifier</key>
      <string>com.aienglishtutor.ipad.webclip</string>
      <key>PayloadType</key>
      <string>com.apple.webClip.managed</string>
      <key>PayloadUUID</key>
      <string>7F42A3B0-1C94-4A6D-9B3E-8E24A0B1C201</string>
      <key>PayloadVersion</key>
      <integer>1</integer>
      <key>Precomposed</key>
      <true/>
      <key>URL</key>
      <string>${escapeXml(appUrl)}</string>${iconXml}
    </dict>
  </array>
  <key>PayloadDescription</key>
  <string>安裝後會在 iPad 主畫面新增「AI 英語私教」獨立全螢幕 App 圖示，完整支援相機拍照翻譯、麥克風口說與真人女聲朗讀。</string>
  <key>PayloadDisplayName</key>
  <string>AI 英語隨身私教 (iPad App)</string>
  <key>PayloadIdentifier</key>
  <string>com.aienglishtutor.ipad.profile</string>
  <key>PayloadOrganization</key>
  <string>AI 英語隨身私教</string>
  <key>PayloadRemovalDisallowed</key>
  <false/>
  <key>PayloadType</key>
  <string>Configuration</string>
  <key>PayloadUUID</key>
  <string>4C18E2D1-62B9-4E83-B945-9A10D8F3E102</string>
  <key>PayloadVersion</key>
  <integer>1</integer>
</dict>
</plist>
`;

    res.setHeader('Content-Type', 'application/x-apple-aspen-config; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      'attachment; filename="AI_English_Tutor_iPad.mobileconfig"'
    );
    res.send(mobileconfig);
  });

  const buildTtsStyle = (pace?: string): string => {
    if (pace === 'slow') {
      return 'Warm, gentle, clear young female American English tutor speaking slowly and clearly for a beginner student, enunciating every word smoothly with natural friendly intonation, never robotic.';
    }
    if (pace === 'medium') {
      return 'Warm, gentle, clear young female American English tutor speaking at a relaxed, slightly slower-than-normal conversational pace like a friendly older sister. Clear articulation, soft smile in her voice, never robotic.';
    }
    return 'Warm, gentle, clear young female American English tutor speaking naturally like a friendly older sister. Clear articulation, soft encouraging smile in her voice, never robotic.';
  };

  // 0. Warm & Clear Female AI Voice TTS (Gemini 3.8 Flash Lite TTS - Unary WAV)
  app.post('/api/tutor/tts', async (req, res) => {
    try {
      const { text = '', pace = 'normal' } = req.body as { text?: string; pace?: string };
      const cleaned = text.trim().slice(0, 600);
      if (!cleaned) {
        res.status(400).json({ error: '沒有要朗讀的英文內容。' });
        return;
      }

      const ttsAi = getTtsAiClient();
      const response = await ttsAi.models.generateContent({
        model: TTS_MODEL_NAME,
        contents: [
          {
            role: 'user',
            parts: [
              {
                text: cleaned,
                speechMetadata: {
                  style: buildTtsStyle(pace),
                },
              },
            ],
          },
        ],
        config: {
          responseModalities: ['AUDIO'],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName: 'Kore' },
            },
          },
        },
      });

      const base64Audio =
        response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;

      if (!base64Audio) {
        res.status(502).json({ error: '語音合成沒有回傳音訊，請稍後再試。' });
        return;
      }

      const wavBuffer = Buffer.from(base64Audio, 'base64');
      res.setHeader('Content-Type', 'audio/wav');
      res.setHeader('Cache-Control', 'private, max-age=3600');
      res.send(wavBuffer);
    } catch (err) {
      const formatted = formatApiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // 0b. True Streaming Warm Female AI Voice TTS (Raw 24kHz 16-bit LE Mono PCM)
  app.post('/api/tutor/tts-stream', async (req, res) => {
    let clientClosed = false;
    req.on('close', () => {
      clientClosed = true;
    });

    try {
      const { text = '', pace = 'normal' } = req.body as { text?: string; pace?: string };
      const cleaned = text.trim().slice(0, 600);
      if (!cleaned) {
        res.status(400).json({ error: '沒有要朗讀的英文內容。' });
        return;
      }

      const ttsAi = getTtsAiClient();
      const stream = await ttsAi.models.generateContentStream({
        model: TTS_MODEL_NAME,
        contents: [
          {
            role: 'user',
            parts: [
              {
                text: cleaned,
                speechMetadata: {
                  style: buildTtsStyle(pace),
                },
              },
            ],
          },
        ],
        config: {
          responseModalities: ['AUDIO'],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName: 'Kore' },
            },
          },
        },
      });

      let headersSent = false;
      for await (const chunk of stream) {
        if (clientClosed) break;
        const parts = chunk.candidates?.[0]?.content?.parts;
        if (!Array.isArray(parts)) continue;
        for (const part of parts) {
          const b64 = part?.inlineData?.data;
          if (!b64) continue;
          let buf = Buffer.from(b64, 'base64');
          // Defensively strip 44-byte RIFF WAV header if a model chunk includes one
          if (
            buf.length >= 44 &&
            buf[0] === 0x52 &&
            buf[1] === 0x49 &&
            buf[2] === 0x46 &&
            buf[3] === 0x46
          ) {
            buf = buf.subarray(44);
          }
          if (buf.length === 0) continue;
          if (!headersSent) {
            res.setHeader('Content-Type', 'audio/pcm; rate=24000');
            res.setHeader('Cache-Control', 'no-cache');
            res.setHeader('X-Content-Type-Options', 'nosniff');
            headersSent = true;
          }
          res.write(buf);
        }
      }

      if (!headersSent && !clientClosed) {
        res.status(502).json({ error: '串流語音沒有回傳音訊，請稍後再試。' });
        return;
      }
      if (!clientClosed) {
        res.end();
      }
    } catch (err) {
      if (!res.headersSent) {
        const formatted = formatApiError(err);
        res.status(formatted.status).json({ error: formatted.message });
      } else if (!clientClosed) {
        res.end();
      }
    }
  });

  // 0c. Universal Mobile Microphone Audio Transcription (iPhone Safari/Chrome & Android)
  app.post('/api/tutor/transcribe', async (req, res) => {
    try {
      const {
        audioBase64 = '',
        mimeType = 'audio/mp4',
        mode = 'en',
      } = req.body as {
        audioBase64?: string;
        mimeType?: string;
        mode?: 'en' | 'bilingual';
      };
      const cleanedAudio = audioBase64.replace(/^data:[^;]+;base64,/, '').trim();
      if (!cleanedAudio) {
        res.status(400).json({ error: '沒有收到錄音資料，請再試一次。' });
        return;
      }

      const cleanMime = String(mimeType || 'audio/mp4').split(';')[0].trim() || 'audio/mp4';
      const ai = getAiClient();
      const prompt =
        mode === 'bilingual'
          ? 'Transcribe this spoken audio accurately into plain text, preserving both Traditional Chinese (Taiwanese Mandarin) and English words naturally as spoken (code-switching allowed, e.g. "I like 珍珠奶茶"). Do not translate, do not add quotes, labels, timestamps, or explanations. If the audio is silent or unintelligible, return an empty string.'
          : 'Transcribe the spoken English in this audio accurately into plain English text only. Do not add quotes, timestamps, labels, or explanations. If the audio is silent or unintelligible, return an empty string.';

      let text = '';
      try {
        const response = await ai.models.generateContent({
          model: TRANSCRIBE_MODEL_NAME,
          contents: [
            {
              role: 'user',
              parts: [
                { text: prompt },
                { inlineData: { mimeType: cleanMime, data: cleanedAudio } },
              ],
            },
          ],
        });
        text = (response.text || '').trim();
      } catch {
        const fallbackRes = await ai.models.generateContent({
          model: MODEL_NAME,
          contents: [
            {
              role: 'user',
              parts: [
                { text: prompt },
                { inlineData: { mimeType: cleanMime, data: cleanedAudio } },
              ],
            },
          ],
        });
        text = (fallbackRes.text || '').trim();
      }

      res.json({ text: text.replace(/^["'「『]+|["'」』]+$/g, '').trim() });
    } catch (err) {
      const formatted = formatApiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // 1. Topic Chat & TV Subtitle Speaking Mode (Upgraded Natural Friend-Like Tone)
  app.post('/api/tutor/chat', async (req, res) => {
    try {
      const {
        messages = [],
        topic = '日常聊天',
        difficulty = 'bridge',
        mode = 'chat',
        startTopic = false,
      } = req.body as {
        messages?: { role: 'user' | 'assistant'; text: string }[];
        topic?: string;
        difficulty?: DifficultyKey;
        mode?: 'chat' | 'theater';
        startTopic?: boolean;
      };

      const levelKey: DifficultyKey =
        difficulty === 'foundation' || difficulty === 'challenge' ? difficulty : 'bridge';
      const sentenceRule =
        mode === 'theater'
          ? '因為現在是「電視字幕口說模式」，englishReply 嚴格限制為 **1～2 句超自然口語短句**（每句絕對不超過 12 個單字）。就像跟好朋友講電話一樣先給真實反應，再順口拋出 1 個超好接話的小問題。'
          : 'englishReply 嚴格限制為 **1～3 句短句**（每句絕對不超過 12 個單字），絕對不可長篇大論！語氣像朋友聊天一樣輕鬆有溫度。';

      const systemInstruction = `你是台灣高一學生的專屬「AI 英語隨身私教」，性格是溫柔、好聊、完全沒有老師架子的學姊（喜歡打電動、看動漫、逛夜市）。學生英文底子偏弱，你的任務是像真朋友一樣陪他輕鬆開口、自然累積語感。

【告別機器人感・自然說話核心規則】
1. 絕對禁止客服腔、課本味或機器人套話（禁止說 "That is a great question!", "Certainly!", "Let us discuss...", "How interesting!" 這種假假的制式句）。
2. 請像真人在聊天一樣，自然使用美式日常縮寫（I'm, you're, don't, that's, wanna, kinda）與生活情緒反應（像 "Oh nice!", "Wait, really?", "Haha no way!", "Ooh I love that!", "Aw, I feel you."），聽起來就像真的朋友在回應他！
3. ${DIFFICULTY_GUIDANCE[levelKey]}
4. ${sentenceRule}
5. 【中英夾雜即時救火隊長】：觀察學生剛才打／說的內容。如果學生文法有錯、字數很少、全講中文、或英文裡夾雜中文（例如「我剛剛去買 珍珠奶茶」或「I wanna go to 夜市」），千萬不要說聽不懂或潑冷水！先自然用簡單英文接他的話題聊下去（englishReply），並在 coachTip 裡當他的即時救火隊長：溫柔把剛才他提到的中文詞彙翻成道地英文並給 1 句超短示範句（例如：『你剛才說的「珍珠奶茶」英文可以講 bubble tea！下次試試說："I bought bubble tea!" 💪』），同時把那個翻出來的實用英文詞放進 vocabList 讓他收進單字庫！
6. 全部中文一律使用自然親切的「台灣繁體中文」。
7. 從這次對話中挑出 2～4 個最實用、高一生值得收進口袋的單字或口語片語放入 vocabList（若有幫學生把中文翻成英文，務必優先放入 vocabList）。
8. 嚴格依照 JSON Schema 回傳。`;

      const trimmedHistory = Array.isArray(messages) ? messages.slice(-10) : [];
      const historyPrompt = trimmedHistory
        .map((m) => `${m.role === 'user' ? '學生' : '學姊私教'}: ${m.text}`)
        .join('\n');

      const userPrompt = startTopic
        ? `目前主題：「${topic}」。請像好朋友剛坐下來聊天一樣，用自然活潑的英文短句開場聊起這個主題！`
        : `目前主題：「${topic}」\n對話紀錄：\n${historyPrompt}\n\n請像真朋友一樣自然接續回覆學生最後一句話。`;

      const ai = getAiClient();
      const response = await ai.models.generateContent({
        model: MODEL_NAME,
        contents: userPrompt,
        config: {
          systemInstruction,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              englishReply: {
                type: Type.STRING,
                description: 'Natural, warm friend-like English reply (1-3 short sentences, <= 12 words each, contractions encouraged).',
              },
              chineseTranslation: {
                type: Type.STRING,
                description: 'Natural Traditional Chinese (Taiwan) translation of englishReply.',
              },
              coachTip: {
                type: Type.STRING,
                description: '1-2 warm, plain-language Taiwanese older-sister coaching sentences (no heavy grammar jargon).',
              },
              vocabList: {
                type: Type.ARRAY,
                items: vocabItemSchema,
                description: '2 to 4 key vocabulary words or phrases from this turn.',
              },
            },
            required: ['englishReply', 'chineseTranslation', 'coachTip', 'vocabList'],
          },
        },
      });

      const data = parseJsonResponse(response.text);
      res.json(data);
    } catch (err) {
      const formatted = formatApiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // 3b. Bidirectional Word / Phrase Quick Lookup (精讀單字雙向快查：英翻中＋中翻英)
  app.post('/api/tutor/word-lookup', async (req, res) => {
    try {
      const { query = '', difficulty = 'bridge' } = req.body as {
        query?: string;
        difficulty?: DifficultyKey;
      };

      const cleaned = query.trim().slice(0, 80);
      if (!cleaned) {
        res.status(400).json({ error: '請先輸入想查的英文或中文單字喔！' });
        return;
      }

      const isZhToEn = /[\u4e00-\u9fff]/.test(cleaned);
      const levelKey: DifficultyKey =
        difficulty === 'foundation' || difficulty === 'challenge' ? difficulty : 'bridge';

      const systemInstruction = `你是台灣高一學生的「極速雙向單字翻譯助手」。
${DIFFICULTY_GUIDANCE[levelKey]}

規則：
1. 若輸入為英文單字或片語（en-to-zh）：回傳 1 筆最核心精準的條目（word 放標準拼法、kkOrPhonetic 放音標、pos 放詞性、meaning 放簡潔自然的台灣繁體中文意思，可列出 1～2 個最常見義項用頓號隔開、example 放 1 句超短自然英文例句供單字庫使用）。
2. 若輸入為中文詞彙（zh-to-en）：回傳 1～3 個台灣高一生最常講、最道地的英文單字或短片語，meaning 寫清楚該英文對應的中文意思與細微語感差別（簡短 10 字內）。
3. 全程保持精簡快速，嚴格依照 JSON Schema 回傳。`;

      const ai = getAiClient();
      const response = await ai.models.generateContent({
        model: MODEL_NAME,
        contents: isZhToEn
          ? `請把這個中文詞彙翻譯成自然實用的英文單字或片語：「${cleaned}」`
          : `請幫我翻譯這個英文單字或片語成台灣繁體中文：「${cleaned}」`,
        config: {
          systemInstruction,
          thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              direction: {
                type: Type.STRING,
                enum: ['en-to-zh', 'zh-to-en'],
              },
              entries: {
                type: Type.ARRAY,
                items: vocabItemSchema,
              },
            },
            required: ['direction', 'entries'],
          },
        },
      });

      const data = parseJsonResponse<{
        direction?: 'en-to-zh' | 'zh-to-en';
        entries?: unknown[];
      }>(response.text);
      res.json({
        direction: data.direction || (isZhToEn ? 'zh-to-en' : 'en-to-zh'),
        query: cleaned,
        entries: Array.isArray(data.entries) ? data.entries : [],
      });
    } catch (err) {
      const formatted = formatApiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // 2. Grammar ER (白話抓錯與道地改寫)
  app.post('/api/tutor/grammar', async (req, res) => {
    try {
      const { sentence = '', difficulty = 'bridge' } = req.body as {
        sentence?: string;
        difficulty?: DifficultyKey;
      };

      const cleaned = sentence.trim();
      if (!cleaned) {
        res.status(400).json({ error: '請先輸入或唸出一句你想檢查的英文句子喔！' });
        return;
      }

      const levelKey: DifficultyKey =
        difficulty === 'foundation' || difficulty === 'challenge' ? difficulty : 'bridge';

      const systemInstruction = `你是台灣高一學生的「英文文法急救站」溫柔學姊私教。學生英文底子較弱，請像朋友一樣親切鼓勵，絕對不要用艱深可怕的文法專有名詞。
${DIFFICULTY_GUIDANCE[levelKey]}

任務要求：
1. corrected：保留學生原本想表達的意思，只修掉文法或用字錯誤，維持簡短好唸。
2. correctedZh：corrected 的自然繁體中文翻譯。
3. natural：老外日常聊天真正會講的更道地口語說法（自然使用縮寫、保持簡短好記，不超過 14 字）。
4. naturalZh：natural 的自然繁體中文翻譯。
5. explanation：用 2 句台灣高中生秒懂的白話文解釋「為什麼這樣改最順」（嚴禁出現「動名詞、分詞構句、關係副詞、時態一致性」等術語）。
6. vocabList：挑出 2～4 個本句最值得收進單字庫的核心字或片語。`;

      const ai = getAiClient();
      const response = await ai.models.generateContent({
        model: MODEL_NAME,
        contents: `學生寫的英文句子：「${cleaned}」\n請幫他做文法急救與道地改寫。`,
        config: {
          systemInstruction,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              corrected: { type: Type.STRING },
              correctedZh: { type: Type.STRING },
              natural: { type: Type.STRING },
              naturalZh: { type: Type.STRING },
              explanation: { type: Type.STRING },
              vocabList: {
                type: Type.ARRAY,
                items: vocabItemSchema,
              },
            },
            required: [
              'corrected',
              'correctedZh',
              'natural',
              'naturalZh',
              'explanation',
              'vocabList',
            ],
          },
        },
      });

      const data = parseJsonResponse<Record<string, unknown>>(response.text);
      res.json({ original: cleaned, ...data });
    } catch (err) {
      const formatted = formatApiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // 3. Article Breakdown (文章精讀翻譯)
  app.post('/api/tutor/article', async (req, res) => {
    try {
      const { articleText = '', difficulty = 'bridge' } = req.body as {
        articleText?: string;
        difficulty?: DifficultyKey;
      };

      const cleaned = articleText.trim();
      if (!cleaned) {
        res.status(400).json({ error: '請先貼上一小段英文文章或課文喔！' });
        return;
      }

      const levelKey: DifficultyKey =
        difficulty === 'foundation' || difficulty === 'challenge' ? difficulty : 'bridge';

      const systemInstruction = `你是台灣高一學生的「英文文章拆解私教」。請把學生貼上來的英文文章切分成一句一句好消化的「逐句中英對照卡片」。
${DIFFICULTY_GUIDANCE[levelKey]}

【嚴禁腦補鐵律】
- 只能逐句拆解學生「實際貼上」的原文句子，絕對禁止自行編造、延伸、續寫或幻想原文沒有寫的內容！
- 如果學生只貼了短短幾個字或一句話，就只拆解那段原文，不可自己補寫一整篇文章。

任務要求：
1. summaryZh：用 1 句親切的台灣繁體中文先告訴學生「這段文章大概在講什麼」，降低閱讀恐懼感。
2. sentences：將原文完整切分為逐句陣列（每項包含 en 原文句子、zh 自然流暢的台灣繁體中文翻譯、以及可選的 note 一句白話重點提示，無艱深文法術語）。
3. vocabList：挑出本篇最值得高一生背下來的 4～6 個核心單字，每個字附發音、詞性、繁體中文意思與超簡短例句。`;

      const ai = getAiClient();
      const response = await ai.models.generateContent({
        model: MODEL_NAME,
        contents: `請幫我逐句拆解並翻譯這段英文文章：\n\n${cleaned}`,
        config: {
          systemInstruction,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              summaryZh: { type: Type.STRING },
              sentences: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    en: { type: Type.STRING },
                    zh: { type: Type.STRING },
                    note: { type: Type.STRING },
                  },
                  required: ['en', 'zh'],
                },
              },
              vocabList: {
                type: Type.ARRAY,
                items: vocabItemSchema,
              },
            },
            required: ['summaryZh', 'sentences', 'vocabList'],
          },
        },
      });

      const data = parseJsonResponse(response.text);
      res.json(data);
    } catch (err) {
      const formatted = formatApiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // 3b. Bidirectional Word / Phrase Quick Lookup (精讀單字雙向快查：英翻中＋中翻英)
  app.post('/api/tutor/word-lookup', async (req, res) => {
    try {
      const { query = '', difficulty = 'bridge' } = req.body as {
        query?: string;
        difficulty?: DifficultyKey;
      };

      const cleaned = query.trim().slice(0, 80);
      if (!cleaned) {
        res.status(400).json({ error: '請先輸入想查的英文或中文單字喔！' });
        return;
      }

      const isZhToEn = /[\u4e00-\u9fff]/.test(cleaned);
      const levelKey: DifficultyKey =
        difficulty === 'foundation' || difficulty === 'challenge' ? difficulty : 'bridge';

      const systemInstruction = `你是台灣高一學生的「極速雙向單字翻譯助手」。
${DIFFICULTY_GUIDANCE[levelKey]}

規則：
1. 若輸入為英文單字或片語（en-to-zh）：回傳 1 筆最核心精準的條目（word 放標準拼法、kkOrPhonetic 放音標、pos 放詞性、meaning 放簡潔自然的台灣繁體中文意思，可列出 1～2 個最常見義項用頓號隔開、example 放 1 句超短自然英文例句供單字庫使用）。
2. 若輸入為中文詞彙（zh-to-en）：回傳 1～3 個台灣高一生最常講、最道地的英文單字或短片語，meaning 寫清楚該英文對應的中文意思與細微語感差別（簡短 10 字內）。
3. 全程保持精簡快速，嚴格依照 JSON Schema 回傳。`;

      const ai = getAiClient();
      const response = await ai.models.generateContent({
        model: MODEL_NAME,
        contents: isZhToEn
          ? `請把這個中文詞彙翻譯成自然實用的英文單字或片語：「${cleaned}」`
          : `請幫我翻譯這個英文單字或片語成台灣繁體中文：「${cleaned}」`,
        config: {
          systemInstruction,
          thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              direction: {
                type: Type.STRING,
                enum: ['en-to-zh', 'zh-to-en'],
              },
              entries: {
                type: Type.ARRAY,
                items: vocabItemSchema,
              },
            },
            required: ['direction', 'entries'],
          },
        },
      });

      const data = parseJsonResponse<{
        direction?: 'en-to-zh' | 'zh-to-en';
        entries?: unknown[];
      }>(response.text);
      res.json({
        direction: data.direction || (isZhToEn ? 'zh-to-en' : 'en-to-zh'),
        query: cleaned,
        entries: Array.isArray(data.entries) ? data.entries : [],
      });
    } catch (err) {
      const formatted = formatApiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // 4. Photo Instant Translation (拍照即時翻譯 - Multimodal Vision)
  app.post('/api/tutor/photo-translate', async (req, res) => {
    try {
      const {
        imageBase64 = '',
        mimeType = 'image/jpeg',
        difficulty = 'bridge',
      } = req.body as {
        imageBase64?: string;
        mimeType?: string;
        difficulty?: DifficultyKey;
      };

      const cleanBase64 = imageBase64.replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, '').trim();
      if (!cleanBase64) {
        res.status(400).json({ error: '沒有收到照片內容，請重新拍照或從相簿選擇一張圖片喔！' });
        return;
      }

      const safeMime = /^image\/(jpeg|jpg|png|webp|heic|heif)$/i.test(mimeType)
        ? mimeType
        : 'image/jpeg';

      const levelKey: DifficultyKey =
        difficulty === 'foundation' || difficulty === 'challenge' ? difficulty : 'bridge';

      const systemInstruction = `你是台灣高一學生的「拍照即時英語翻譯私教」。學生拍下了一張照片（可能是英文課本、考卷、菜單、路標、遊戲畫面、商品包裝，或日常生活物品）。
${DIFFICULTY_GUIDANCE[levelKey]}

任務要求：
1. sceneContext：簡短說明照片裡是什麼類型（例如「英文課文段落」、「餐廳菜單」、「遊戲說明畫面」、「英文考卷」或「生活物品」）。
2. summaryZh：用 1 句親切的台灣繁體中文先告訴學生這張照片整體在講什麼。
3. sentences：
   - 如果照片裡有英文文字：完整精準辨識出英文內容，切成一句一句（或一條一條菜單/標語），每項附 en（辨識出的英文）、zh（自然流暢的台灣繁體中文翻譯）、note（可選的一句白話小提醒，零艱深術語）。
   - 如果照片裡沒有英文文字（例如拍到一個物品或風景）：主動用 2～3 句適合高一生學的簡單英文描述這個物品／畫面，並附上中文翻譯，幫他順便學生活英文！
4. vocabList：從這張照片挑出 3～6 個最值得收進單字庫的核心英文單字（含音標、詞性、繁體中文意思、簡短例句）。`;

      const ai = getAiClient();
      const response = await ai.models.generateContent({
        model: MODEL_NAME,
        contents: {
          parts: [
            {
              inlineData: {
                mimeType: safeMime,
                data: cleanBase64,
              },
            },
            {
              text: '請辨識這張照片中的英文內容，逐句中英對照翻譯並整理必背核心單字卡。',
            },
          ],
        },
        config: {
          systemInstruction,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              sceneContext: { type: Type.STRING },
              summaryZh: { type: Type.STRING },
              sentences: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    en: { type: Type.STRING },
                    zh: { type: Type.STRING },
                    note: { type: Type.STRING },
                  },
                  required: ['en', 'zh'],
                },
              },
              vocabList: {
                type: Type.ARRAY,
                items: vocabItemSchema,
              },
            },
            required: ['sceneContext', 'summaryZh', 'sentences', 'vocabList'],
          },
        },
      });

      const data = parseJsonResponse(response.text);
      res.json(data);
    } catch (err) {
      const formatted = formatApiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // 5. Extract Vocabulary List from PDF / Image / Text for Weekly Shadowing Planner
  app.post('/api/tutor/extract-vocab', async (req, res) => {
    try {
      const {
        rawText = '',
        fileBase64 = '',
        mimeType = '',
        difficulty = 'bridge',
      } = req.body as {
        rawText?: string;
        fileBase64?: string;
        mimeType?: string;
        difficulty?: DifficultyKey;
      };

      const cleanedText = rawText.trim().slice(0, 12000);
      const cleanedFile = fileBase64.replace(/^data:[^;]+;base64,/, '').trim();
      if (!cleanedText && !cleanedFile) {
        res.status(400).json({ error: '請先上傳單字 PDF／圖片，或貼上單字清單喔！' });
        return;
      }

      const levelKey: DifficultyKey =
        difficulty === 'foundation' || difficulty === 'challenge' ? difficulty : 'bridge';

      const systemInstruction = `你是台灣高一學生的「英文單字整理助手」。請從使用者提供的 PDF 檔案、照片或文字清單中，擷取出所有值得練習的英文單字與片語。
${DIFFICULTY_GUIDANCE[levelKey]}

規則：
1. 【嚴禁編造】只能擷取檔案或文字中實際出現的英文單字／片語，絕對不可自己憑空發明清單裡沒有的字！
2. 去除重複字、頁碼、純數字或無意義標題；最多整理前 50 個重點英文單字／片語。
3. 幫每個字補齊音標（kkOrPhonetic）、詞性（pos）、簡潔精準的台灣繁體中文意思（meaning，若檔案原本有中文就參考原中文）、以及 1 句超短自然例句（example）。
4. 嚴格依照 JSON Schema 回傳。`;

      const parts: Array<
        { text: string } | { inlineData: { mimeType: string; data: string } }
      > = [];
      if (cleanedFile) {
        const safeMime =
          mimeType === 'application/pdf' || mimeType.startsWith('image/')
            ? mimeType
            : 'application/pdf';
        parts.push({
          inlineData: {
            mimeType: safeMime,
            data: cleanedFile,
          },
        });
      }
      parts.push({
        text: cleanedText
          ? `請從以下內容擷取所有英文單字並補齊台灣繁體中文意思與音標：\n\n${cleanedText}`
          : '請讀取這份檔案中的所有英文單字與片語，整理成單字清單並補齊音標與台灣繁體中文意思。',
      });

      const ai = getAiClient();
      const response = await ai.models.generateContent({
        model: MODEL_NAME,
        contents: { parts },
        config: {
          systemInstruction,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              sourceTitle: { type: Type.STRING },
              words: {
                type: Type.ARRAY,
                items: vocabItemSchema,
              },
            },
            required: ['words'],
          },
        },
      });

      const data = parseJsonResponse<{
        sourceTitle?: string;
        words?: unknown[];
      }>(response.text);
      res.json({
        sourceTitle: data.sourceTitle || '',
        words: Array.isArray(data.words) ? data.words : [],
      });
    } catch (err) {
      const formatted = formatApiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // 6. Generate Daily Short Shadowing Lesson (3–4 rhythmic sentences using today's target words)
  app.post('/api/tutor/shadowing-lesson', async (req, res) => {
    try {
      const { words = [], difficulty = 'bridge' } = req.body as {
        words?: { word: string; meaning?: string }[];
        difficulty?: DifficultyKey;
      };

      const targetList = (Array.isArray(words) ? words : [])
        .map((w) => ({
          word: String(w?.word || '').trim(),
          meaning: String(w?.meaning || '').trim(),
        }))
        .filter((w) => w.word)
        .slice(0, 8);

      if (!targetList.length) {
        res.status(400).json({ error: '今天還沒有分配到單字喔，請先安排本週課程！' });
        return;
      }

      const levelKey: DifficultyKey =
        difficulty === 'foundation' || difficulty === 'challenge' ? difficulty : 'bridge';

      const wordPrompt = targetList
        .map((w) => (w.meaning ? `${w.word}（${w.meaning}）` : w.word))
        .join('、');

      const systemInstruction = `你是台灣高一學生的「英文影子跟讀（Shadowing）編劇私教」。請用今日指定的少數幾個單字，寫一段超自然、節奏順口、非常適合「一句一句跟著唸」的簡短生活英文小段落。
${DIFFICULTY_GUIDANCE[levelKey]}

核心規範：
1. 整段嚴格控制在 **3～4 句短句**，每句長度 **6～12 個英文單字**（太長小孩跟唸會喘不過氣！）。
2. 今日指定單字【必須全部自然用進去】，可以自然變化時態或複數，讓學生在真實生活情境中記住這些字（例如校園、朋友聊天、遊戲、美食或日常小故事）。
3. 語氣像真實的日常美式口語（可用自然縮寫 I'm, don't, it's），讀起來順口有節奏感。
4. 每句都附上自然流暢的台灣繁體中文翻譯（zh）以及這句有用到的今日目標單字陣列（targetWords）。`;

      const ai = getAiClient();
      const response = await ai.models.generateContent({
        model: MODEL_NAME,
        contents: `請用以下今日單字編寫 3～4 句適合一句一句跟唸的短篇影子練習：${wordPrompt}`,
        config: {
          systemInstruction,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              titleZh: { type: Type.STRING },
              sentences: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    en: { type: Type.STRING },
                    zh: { type: Type.STRING },
                    targetWords: {
                      type: Type.ARRAY,
                      items: { type: Type.STRING },
                    },
                  },
                  required: ['en', 'zh', 'targetWords'],
                },
              },
            },
            required: ['titleZh', 'sentences'],
          },
        },
      });

      const data = parseJsonResponse<{
        titleZh?: string;
        sentences?: unknown[];
      }>(response.text);
      res.json({
        titleZh: data.titleZh || '今日影子練習短文',
        sentences: Array.isArray(data.sentences) ? data.sentences : [],
      });
    } catch (err) {
      const formatted = formatApiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();

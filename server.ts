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
  app.use(express.json({ limit: '12mb' }));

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

  // 0. Warm & Clear Female AI Voice TTS (Gemini 3.8 Flash Lite TTS)
  app.post('/api/tutor/tts', async (req, res) => {
    try {
      const { text = '' } = req.body as { text?: string };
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
                  style:
                    'Warm, gentle, clear young female American English tutor speaking naturally like a friendly older sister. Clear articulation, soft encouraging smile in her voice, never robotic.',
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
5. 【動態跟隨程度】：觀察學生剛才打／說的英文程度。即使文法有錯、字數很少或夾雜中文，都千萬不要潑冷水！先自然接他的話題聊下去，再把更道地的講法用 1～2 句台灣高中生秒懂的白話口吻寫在 coachTip 裡溫柔分享（嚴禁艱深文法術語）。
6. 全部中文一律使用自然親切的「台灣繁體中文」。
7. 從這次對話中挑出 2～4 個最實用、高一生值得收進口袋的單字或口語片語放入 vocabList。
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

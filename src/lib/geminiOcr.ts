/**
 * Google Gemini Multimodal Vision AI を用いた住民票・通帳写真の実AI-OCR自動読み取りエンジン
 */

import { supabase } from './supabase';

export interface ParsedResidentCertificate {
  name: string;
  nameKana: string;
  birthDate: string;
  address: string;
  householderName: string;
  householderRelation: string;
}

export interface ParsedBankPassbook {
  bankName: string;
  branchName: string;
  accountType: 'ordinary' | 'current';
  accountNumber: string;
  accountHolder: string;
}

/**
 * 有効なGemini APIキーをDB（system_settings）またはlocalStorageから取得
 */
async function getGeminiApiKey(): Promise<string | null> {
  // 1. localStorage から取得
  const localKey = localStorage.getItem('platform_gemini_api_key') || localStorage.getItem('gemini_api_key_custom');
  if (localKey && localKey.trim()) {
    return localKey.trim();
  }

  // 2. system_settings テーブルから取得
  try {
    const { data } = await supabase.from('system_settings').select('gemini_api_key').limit(1).maybeSingle();
    if (data?.gemini_api_key && data.gemini_api_key.trim()) {
      return data.gemini_api_key.trim();
    }
  } catch (e) {
    console.warn('Could not fetch gemini_api_key from DB:', e);
  }

  return null;
}

/**
 * Base64データURIから純粋なBase64文字列とMIMEタイプを分離
 */
function parseBase64Data(dataUrl: string): { mimeType: string; base64: string } {
  if (dataUrl.startsWith('data:')) {
    const parts = dataUrl.split(',');
    const mimeMatch = parts[0].match(/:(.*?);/);
    const mimeType = mimeMatch ? mimeMatch[1] : 'image/jpeg';
    return { mimeType, base64: parts[1] || '' };
  }
  return { mimeType: 'image/jpeg', base64: dataUrl };
}

/**
 * Gemini Vision API を直接呼び出して画像を解析
 */
async function callGeminiVision(apiKey: string, base64Image: string, promptText: string): Promise<string> {
  const { mimeType, base64 } = parseBase64Data(base64Image);

  // Google公式の最新版自動追従エイリアス（gemini-flash-latest）を使用
  const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-flash-latest:generateContent?key=${apiKey}`;

  const requestBody = {
    contents: [
      {
        role: 'user',
        parts: [
          { text: promptText },
          {
            inline_data: {
              mime_type: mimeType,
              data: base64
            }
          }
        ]
      }
    ],
    generationConfig: {
      temperature: 0.1,
      response_mime_type: 'application/json'
    }
  };

  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(requestBody)
  });

  if (!response.ok) {
    const errData = await response.json().catch(() => ({}));
    throw new Error(errData.error?.message || `Gemini API Error: ${response.status}`);
  }

  const result = await response.json();
  const rawText = result.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!rawText) {
    throw new Error('Gemini APIからテキスト応答が得られませんでした。');
  }

  return rawText;
}

/**
 * 住民票の写し写真からGemini AIで文字情報を実抽出
 */
export async function parseResidentCertificateImage(base64Image: string): Promise<ParsedResidentCertificate> {
  const apiKey = await getGeminiApiKey();

  if (apiKey) {
    try {
      const prompt = `あなたは日本の公的書類（住民票の写し）を高精度に読み取るAI-OCRエキスパートです。
添付された住民票の写真画像から、以下の項目を正確に読み取り、必ず指定のJSONスキーマで返してください。
読み取れない項目は空文字 "" としてください。

【出力JSONスキーマ】
{
  "name": "本人の氏名（例: 山田 太郎）",
  "nameKana": "氏名のフリガナ（例: ヤマダ タロウ）",
  "birthDate": "生年月日（YYYY-MM-DD形式 例: 1995-04-15）",
  "address": "現住所（都道府県・市区町村・番地・マンション名部屋番号）",
  "householderName": "世帯主の氏名（例: 山田 太郎）",
  "householderRelation": "世帯主との続柄（本人、夫、妻、子、父、母など）"
}`;

      const rawJson = await callGeminiVision(apiKey, base64Image, prompt);
      const parsed = JSON.parse(rawJson);

      return {
        name: parsed.name || '',
        nameKana: parsed.nameKana || '',
        birthDate: parsed.birthDate || '',
        address: parsed.address || '',
        householderName: parsed.householderName || parsed.name || '',
        householderRelation: parsed.householderRelation || '本人'
      };
    } catch (err: any) {
      console.warn('Gemini Vision OCR API failed:', err);
    }
  }

  // APIキー未設定またはエラー時は空データを返却し、手動入力を促す
  return {
    name: '',
    nameKana: '',
    birthDate: '',
    address: '',
    householderName: '',
    householderRelation: '本人'
  };
}

/**
 * 通帳の見開き写真・キャッシュカードからGemini AIで口座情報を実抽出
 */
export async function parseBankPassbookImage(base64Image: string): Promise<ParsedBankPassbook> {
  const apiKey = await getGeminiApiKey();

  if (apiKey) {
    try {
      const prompt = `あなたは日本の銀行通帳（見開き面）やキャッシュカードを高精度に読み取るAI-OCRエキスパートです。
添付された画像から、以下の金融機関口座情報を正確に読み取り、必ず指定のJSONスキーマで返してください。

【出力JSONスキーマ】
{
  "bankName": "金融機関名・銀行名（例: 三井住友銀行、三菱UFJ銀行、みずほ銀行、ゆうちょ銀行など）",
  "branchName": "支店名（例: 新宿支店、本店、〇〇支店）",
  "accountType": "ordinary または current (普通預金なら ordinary, 当座預金なら current)",
  "accountNumber": "口座番号（半角数字7桁）",
  "accountHolder": "口座名義人カナ（カタカナ半角/全角）"
}`;

      const rawJson = await callGeminiVision(apiKey, base64Image, prompt);
      const parsed = JSON.parse(rawJson);

      return {
        bankName: parsed.bankName || '',
        branchName: parsed.branchName || '',
        accountType: (parsed.accountType === 'current' ? 'current' : 'ordinary'),
        accountNumber: parsed.accountNumber || '',
        accountHolder: parsed.accountHolder || ''
      };
    } catch (err: any) {
      console.warn('Gemini Vision OCR API for Passbook failed:', err);
    }
  }

  // APIキー未設定またはエラー時は空データを返却し、手動入力を促す
  return {
    bankName: '',
    branchName: '',
    accountType: 'ordinary',
    accountNumber: '',
    accountHolder: ''
  };
}

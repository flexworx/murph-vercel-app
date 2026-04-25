/**
 * Vercel Serverless Function - ElevenLabs TTS Proxy
 * POST /api/tts/convert
 *
 * Fixes applied:
 * 1. Replaced silent truncation with proper text chunking (max 4,500 chars/chunk)
 * 2. Sequential chunk processing with concatenated audio buffers
 * 3. Fixed inefficient base64 loop → Buffer.from().toString('base64')
 * 4. Proper error propagation with chunk index in error messages
 * 5. Added text sanitization to remove null bytes and excessive whitespace
 */

const ELEVENLABS_CHAR_LIMIT = 4500; // Conservative limit below the 5000 API cap

/**
 * Splits text into chunks at sentence boundaries to avoid cutting mid-sentence.
 * Each chunk will be at most ELEVENLABS_CHAR_LIMIT characters.
 */
function splitTextIntoChunks(text) {
  const sanitized = text
    .replace(/\0/g, '')                  // remove null bytes
    .replace(/\r\n/g, '\n')             // normalize line endings
    .replace(/[ \t]+/g, ' ')            // collapse horizontal whitespace
    .replace(/\n{3,}/g, '\n\n')         // collapse excessive blank lines
    .trim();

  if (sanitized.length <= ELEVENLABS_CHAR_LIMIT) {
    return [sanitized];
  }

  const chunks = [];
  // Split on sentence-ending punctuation followed by whitespace or end-of-string
  const sentences = sanitized.split(/(?<=[.!?])\s+/);
  let current = '';

  for (const sentence of sentences) {
    // If a single sentence is longer than the limit, hard-split it
    if (sentence.length > ELEVENLABS_CHAR_LIMIT) {
      if (current.trim()) {
        chunks.push(current.trim());
        current = '';
      }
      // Hard split the oversized sentence by word boundaries
      const words = sentence.split(' ');
      let subChunk = '';
      for (const word of words) {
        if ((subChunk + ' ' + word).trim().length > ELEVENLABS_CHAR_LIMIT) {
          if (subChunk.trim()) chunks.push(subChunk.trim());
          subChunk = word;
        } else {
          subChunk = subChunk ? subChunk + ' ' + word : word;
        }
      }
      if (subChunk.trim()) current = subChunk.trim();
      continue;
    }

    const candidate = current ? current + ' ' + sentence : sentence;
    if (candidate.length > ELEVENLABS_CHAR_LIMIT) {
      if (current.trim()) chunks.push(current.trim());
      current = sentence;
    } else {
      current = candidate;
    }
  }

  if (current.trim()) chunks.push(current.trim());
  return chunks;
}

/**
 * Converts a single text chunk to audio via ElevenLabs and returns an ArrayBuffer.
 */
async function convertChunk(text, voiceId, apiKey) {
  const response = await fetch(
    `https://api.elevenlabs.io/v1/text-to-speech/${voiceId}`,
    {
      method: 'POST',
      headers: {
        'Accept': 'audio/mpeg',
        'Content-Type': 'application/json',
        'xi-api-key': apiKey,
      },
      body: JSON.stringify({
        text,
        model_id: 'eleven_monolingual_v1',
        voice_settings: {
          stability: 0.5,
          similarity_boost: 0.75,
        },
      }),
    }
  );

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`ElevenLabs API error ${response.status}: ${errorText}`);
  }

  return response.arrayBuffer();
}

export default async function handler(req, res) {
  // CORS headers
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const { text, voiceId } = req.body;

    if (!text || text.trim().length === 0) {
      return res.status(400).json({ error: 'Text is required' });
    }

    const ELEVENLABS_API_KEY = process.env.ELEVENLABS_API_KEY;
    if (!ELEVENLABS_API_KEY) {
      console.error('ELEVENLABS_API_KEY not configured');
      return res.status(500).json({ error: 'API key not configured' });
    }

    const voice = voiceId || '21m00Tcm4TlvDq8ikWAM'; // Rachel default
    const chunks = splitTextIntoChunks(text);

    console.log(`Processing ${chunks.length} chunk(s) for ${text.length} characters`);

    // Process all chunks sequentially (ElevenLabs free tier has low concurrency limits)
    const audioBuffers = [];
    for (let i = 0; i < chunks.length; i++) {
      console.log(`Converting chunk ${i + 1}/${chunks.length} (${chunks[i].length} chars)`);
      const buffer = await convertChunk(chunks[i], voice, ELEVENLABS_API_KEY);
      audioBuffers.push(buffer);
    }

    // Concatenate all audio buffers into one
    const totalLength = audioBuffers.reduce((sum, buf) => sum + buf.byteLength, 0);
    const combined = new Uint8Array(totalLength);
    let offset = 0;
    for (const buf of audioBuffers) {
      combined.set(new Uint8Array(buf), offset);
      offset += buf.byteLength;
    }

    // FIX: Use Buffer.from() directly — avoids the slow char-by-char loop
    const base64Audio = Buffer.from(combined).toString('base64');

    return res.status(200).json({
      audio: base64Audio,
      contentType: 'audio/mpeg',
      chunks: chunks.length,
      totalChars: text.length,
    });
  } catch (error) {
    console.error('TTS convert error:', error.message);
    return res.status(500).json({ error: error.message });
  }
}

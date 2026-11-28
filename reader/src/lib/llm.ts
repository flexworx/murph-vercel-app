// Qwen (via Ollama on the R7625): understands commands the simple parser didn't, and summarizes sections.
import { chat, serverConfig } from './api';
import { validateCommand, type Command } from './commands';

const COMMAND_SYSTEM = `You turn a spoken request to a read-aloud app into ONE JSON command. Reply with JSON only.
Allowed:
{"type":"pause"} {"type":"resume"} {"type":"stop"} {"type":"faster"} {"type":"slower"}
{"type":"speed","value":<0.5-3>} {"type":"next"} {"type":"previous"} {"type":"nextParagraph"} {"type":"previousParagraph"}
{"type":"goToPage","page":<int>} {"type":"goToSection","section":<int>} {"type":"addNote","text":"<note>"}
{"type":"highlight"} {"type":"remind","minutesFromNow":<number>,"message":"<text>"} {"type":"fromBeginning"}
{"type":"whereAmI"} {"type":"summarize"}
If the request is not a command for the app (for example it is the book being read aloud, or background talk), reply {"type":"none"}.`;

export async function interpretCommand(heard: string, now = new Date()): Promise<Command | null> {
  const { llmModel } = await serverConfig();
  const out = await chat(llmModel, COMMAND_SYSTEM, `Current time: ${now.toString()}\nRequest: ${heard}`, true, 15_000);
  try {
    return validateCommand(JSON.parse(out), now);
  } catch (err) {
    console.warn('interpretCommand: model reply was not JSON', { chars: out.length, message: (err as Error).message });
    return null;
  }
}

export async function summarize(title: string, text: string): Promise<string> {
  const { llmModel } = await serverConfig();
  const clipped = text.length > 24_000 ? text.slice(0, 24_000) + ' …' : text;
  return chat(llmModel, 'Summarize the passage for someone listening to it read aloud. Use 3-6 short bullet points in plain English. No preamble.', `Document: ${title}\n\n${clipped}`, false, 90_000);
}

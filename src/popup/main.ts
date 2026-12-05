import { request } from '../shared/messages.ts';

async function showVersion(output: HTMLElement): Promise<void> {
  const reply = await request({ type: 'getDebugInfo' });
  output.textContent = reply.ok ? `eazy-notes v${reply.data.version}` : reply.error.message;
}

const output = document.getElementById('version');
if (output) {
  showVersion(output).catch((error: unknown) => {
    console.error('[popup] getDebugInfo failed', error);
  });
}

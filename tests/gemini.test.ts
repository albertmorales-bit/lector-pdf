import { describe, expect, it } from 'vitest';
import { buildGeminiInput, geminiHttpError, parseGeminiEvent, readSse } from '../server/gemini';
import { validateAsk } from '../server/asistente';
import { parseModelOutput } from '../server/traductor';
import { costUSD, formatUSD } from '../src/lib/ask';
import { bestEngine } from '../src/lib/translate';

describe('motor gratuito (Gemini)', () => {
  it('el modo gratis se acepta y no cuesta nada', () => {
    const v = validateAsk({ mode: 'gratis', context: 'a', turns: [{ role: 'user', content: 'q' }] });
    expect('error' in v ? null : v.mode).toBe('gratis');
    expect(costUSD('gratis', { input: 1_000_000, output: 1_000_000 })).toBe(0);
    expect(formatUSD(0)).toBe('0 $');
  });

  it('manda el libro, la conversación anterior y la pregunta en un solo texto', () => {
    const txt = buildGeminiInput({
      title: 'T',
      scope: 'p. 1',
      context: '[p. 1]\nHello',
      turns: [
        { role: 'user', content: 'q1' },
        { role: 'assistant', content: 'a1' },
        { role: 'user', content: 'q2' },
      ],
    });
    expect(txt).toContain('<libro>\n[p. 1]\nHello\n</libro>');
    expect(txt).toContain('Pregunta: q1');
    expect(txt).toContain('Tu respuesta: a1');
    expect(txt.trim().endsWith('Pregunta: q2')).toBe(true);
    expect(buildGeminiInput({ title: '', scope: '', context: 'x', turns: [{ role: 'user', content: 'q' }] })).not.toContain('conversacion_anterior');
  });

  it('entiende los eventos del flujo y no rompe con datos raros', () => {
    expect(parseGeminiEvent('step.delta', '{"event_type":"step.delta","delta":{"type":"text","text":"Hola"}}')).toEqual({ text: 'Hola' });
    expect(parseGeminiEvent('step.delta', '{"delta":{"type":"thought_summary","text":"x"}}')).toBeNull();
    expect(
      parseGeminiEvent('interaction.completed', '{"interaction":{"status":"completed","usage":{"total_input_tokens":120,"total_output_tokens":30,"total_thought_tokens":5}}}'),
    ).toEqual({ usage: { input: 120, output: 35 } });
    expect(parseGeminiEvent('interaction.completed', '{"interaction":{"status":"incomplete"}}')).toEqual({ incomplete: true });
    expect(parseGeminiEvent('', '{"error":{"message":"cuota"}}')).toEqual({ error: 'cuota' });
    expect(parseGeminiEvent('done', '[DONE]')).toBeNull();
    expect(parseGeminiEvent('x', 'no es json')).toBeNull();
  });

  it('lee el flujo SSE aunque los trozos lleguen partidos', async () => {
    const enc = new TextEncoder();
    const parts = ['event: step.delta\ndata: {"delta":{"type":"text","te', 'xt":"Ho"}}\n\nevent: step.delta\r\ndata: {"delta":{"type":"text","text":"la"}}\r\n\r\n', 'event: done\ndata: [DONE]\n\n'];
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        parts.forEach((p) => c.enqueue(enc.encode(p)));
        c.close();
      },
    });
    const out: unknown[] = [];
    await readSse(body, (e) => out.push(e));
    expect(out).toEqual([{ text: 'Ho' }, { text: 'la' }]);
  });

  it('explica en claro los errores de Google', () => {
    expect(geminiHttpError(429, '')).toContain('límite gratuito');
    expect(geminiHttpError(403, '')).toContain('clave');
    expect(geminiHttpError(400, 'API key not valid')).toContain('no es válida');
    expect(geminiHttpError(503, '')).toContain('en un rato');
  });

  it('el traductor prefiere el motor gratis con contexto', () => {
    expect(bestEngine({ gemini: true, claude: true, chrome: true })).toBe('gemini');
    expect(bestEngine({ gemini: false, claude: true, chrome: true })).toBe('claude');
    expect(bestEngine({ gemini: false, claude: false, chrome: true })).toBe('chrome');
    expect(bestEngine({ gemini: false, claude: false, chrome: false })).toBeNull();
  });

  it('quita los asteriscos de Gemini en la traducción y las notas', () => {
    const r = parseModelOutput('TRADUCCIÓN:\n**bonos** y acciones\nNOTAS:\n* En España se usa «acciones» para *equities*.\n- 2 * 3 sigue igual');
    expect(r.translation).toBe('bonos y acciones');
    expect(r.notes).toEqual(['En España se usa «acciones» para equities.', '2 * 3 sigue igual']);
  });
});

// Versión web: aquí cada persona pega SU clave gratuita de Gemini. Se comprueba con una
// pregunta mínima y se guarda solo en su navegador; va de su ordenador a Google sin pasar por esta web.
import { useEffect, useState } from 'react';
import { clearGeminiKey, getGeminiKey, looksLikeGeminiKey, onGeminiKeyChange, setGeminiKey, testGeminiKey } from '../lib/webApi';

export function GeminiKeyForm({ compact = false }: { compact?: boolean }) {
  const [saved, setSaved] = useState(getGeminiKey);
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => onGeminiKeyChange(() => setSaved(getGeminiKey())), []);

  const save = async () => {
    const k = value.trim();
    if (!looksLikeGeminiKey(k)) {
      setProblem('Eso no parece una clave de Gemini: es una cadena larga, sin espacios, que crea Google AI Studio.');
      return;
    }
    setBusy(true);
    setProblem(null);
    const err = await testGeminiKey(k);
    setBusy(false);
    if (err) {
      setProblem(err);
      return;
    }
    setValue('');
    setGeminiKey(k);
  };

  if (saved) {
    return (
      <div className="key-form is-saved">
        <p>
          <strong>Tu clave de Gemini está guardada en este navegador</strong> (termina en …{saved.slice(-4)}).
        </p>
        <button className="link-btn" onClick={() => window.confirm('¿Quitar tu clave de Gemini de este navegador?') && clearGeminiKey()}>
          Quitar mi clave
        </button>
      </div>
    );
  }

  return (
    <div className="key-form notice">
      <p>
        <strong>Para usar la IA gratis, pega tu clave de Gemini.</strong>
        {!compact && (
          <>
            {' '}
            Entra en{' '}
            <a href="https://aistudio.google.com/apikey" target="_blank" rel="noopener noreferrer">
              aistudio.google.com
            </a>{' '}
            con tu cuenta de Google, pulsa «Create API key» y cópiala (no pide tarjeta).
          </>
        )}
      </p>
      <form
        className="key-form-row"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <input
          className="tr-select key-input"
          type="password"
          autoComplete="off"
          spellCheck={false}
          placeholder="Pega aquí tu clave"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          aria-label="Tu clave de Gemini"
          disabled={busy}
        />
        <button className="btn btn-ink" type="submit" disabled={busy || !value.trim()}>
          {busy ? 'Comprobando…' : 'Guardar'}
        </button>
      </form>
      {problem && (
        <p className="key-problem" role="alert">
          {problem}
        </p>
      )}
      <p className="muted key-note">
        Se guarda solo en este navegador y va directamente de tu ordenador a Google: esta web no la ve ni la guarda. En el plan gratuito, Google puede usar el texto que
        envías para mejorar sus productos.
      </p>
    </div>
  );
}

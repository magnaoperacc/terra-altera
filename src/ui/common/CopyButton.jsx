import { useEffect, useRef, useState } from 'react';
import { copyText } from '../../copyText.js';

const COPIED_MS = 1500;

const ClipboardIcon = (
  <svg className="copy-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    <rect x="8" y="3.5" width="11" height="14" rx="1.6" />
    <path d="M6.2 7.2H5.4A1.6 1.6 0 0 0 3.8 8.8v10.4A1.6 1.6 0 0 0 5.4 20.8H14a1.6 1.6 0 0 0 1.6-1.6v-.8" />
  </svg>
);

const CheckIcon = (
  <svg className="copy-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    <path d="M5 12.5 9.5 17 19 7.5" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

/** Clipboard control that copies `text` and briefly confirms with a check and "Copied". */
export function CopyButton({ text, className = '' }) {
  const [copied, setCopied] = useState(false);
  const [failed, setFailed] = useState(false);
  const timer = useRef(0);

  useEffect(() => () => clearTimeout(timer.current), []);

  const onCopy = async () => {
    const ok = await copyText(text);
    clearTimeout(timer.current);
    if (ok) {
      setFailed(false);
      setCopied(true);
      timer.current = setTimeout(() => setCopied(false), COPIED_MS);
    } else {
      setCopied(false);
      setFailed(true);
      timer.current = setTimeout(() => setFailed(false), COPIED_MS);
    }
  };

  return (
    <button
      type="button"
      className={`copy-btn${copied ? ' copied' : ''}${className ? ` ${className}` : ''}`}
      aria-label="Copy"
      onClick={onCopy}
    >
      {copied ? CheckIcon : ClipboardIcon}
      {copied && <span className="copy-btn-label">Copied</span>}
      <span className="sr-only" aria-live="polite">
        {copied ? 'Copied' : failed ? 'Could not copy' : ''}
      </span>
    </button>
  );
}

/**
 * A block of text meant to be copied, with the copy control in the top-right.
 * `text` is what lands on the clipboard, so it should match what is shown.
 */
export function CopyableBlock({ text, children, inline = false, className = '' }) {
  return (
    <div className={`copyable-block${inline ? ' copyable-block-inline' : ''}${className ? ` ${className}` : ''}`}>
      <div className="copyable-block-body">{children}</div>
      <CopyButton text={text} />
    </div>
  );
}

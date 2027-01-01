import { useState } from "react";
import { Link } from "react-router-dom";
import BeaconRing from "./BeaconRing.jsx";
import "./CodeDisplay.css";

function fallbackCopy(text) {
  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "");
  textarea.style.position = "fixed";
  textarea.style.opacity = "0";
  document.body.appendChild(textarea);
  textarea.select();
  const ok = document.execCommand("copy");
  document.body.removeChild(textarea);
  return ok;
}

export default function CodeDisplay({ code, link, linkToken, filename, size, expiresAt }) {
  const [codeCopied, setCodeCopied] = useState(false);
  const [linkCopied, setLinkCopied] = useState(false);

  const token =
    linkToken || (typeof link === "string" ? link.split("/r/")[1] : "");
  const sharePath = token ? `/r/${token}` : "";
  const shareLink = sharePath
    ? `${window.location.origin}${sharePath}`
    : link;

  const copy = async (text, setter) => {
    let copied = false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        copied = true;
      }
    } catch {
      copied = false;
    }

    if (!copied) {
      try {
        copied = fallbackCopy(text);
      } catch {
        copied = false;
      }
    }

    if (copied) {
      setter(true);
      setTimeout(() => setter(false), 2000);
    }
  };

  const formatSize = (bytes) => {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  };

  const expiryLabel = expiresAt
    ? new Date(expiresAt).toLocaleString(undefined, {
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
      })
    : null;

  return (
    <div className="code-display">
      <div className="code-display__stage">
        <BeaconRing />
        <div className="code-display__content">
          <p className="code-display__eyebrow">Transfer ready</p>
          <div className="code-display__chars">
            {code.split("").map((char, i) => (
              <span
                key={i}
                className="code-display__char"
                style={{ animationDelay: `${i * 90}ms` }}
              >
                {char}
              </span>
            ))}
          </div>
          <p className="code-display__filename" title={filename}>
            {filename} · {formatSize(size)}
          </p>
        </div>
      </div>

      <div className="code-display__actions">
        <button
          className="code-display__action-btn"
          onClick={() => copy(code, setCodeCopied)}
        >
          {codeCopied ? "Code copied" : "Copy code"}
        </button>
        <button
          className="code-display__action-btn code-display__action-btn--secondary"
          onClick={() => copy(shareLink, setLinkCopied)}
        >
          {linkCopied ? "Link copied" : "Copy link"}
        </button>
      </div>

      {sharePath && (
        <div className="code-display__link-row">
          <Link to={sharePath} className="code-display__link">
            {shareLink}
          </Link>
        </div>
      )}

      <div className="code-display__meta">
        <p>Share the code over a call or text — or send the link directly.</p>
        {expiryLabel && <p className="code-display__expiry">Expires {expiryLabel}</p>}
      </div>
    </div>
  );
}

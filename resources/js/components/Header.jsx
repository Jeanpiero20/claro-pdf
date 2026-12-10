import { FileText, Globe, Grid2x2, Moon, Server, ShieldCheck, Sun } from 'lucide-react';
import { TOOLS } from '../data/tools';
import { UI_TEXT, localizeTool } from '../i18n/translations';

export default function Header({
  activeToolId,
  backendStatus,
  theme,
  onToggleTheme,
  lang,
  onToggleLang,
  onSelectTool,
  onGoHome,
}) {
  const t = UI_TEXT[lang] || UI_TEXT.es;
  const featuredTools = TOOLS.filter((tool) => tool.featuredNav).map((tool) =>
    localizeTool(tool, lang)
  );
  const proActive = Boolean(backendStatus?.online);

  return (
    <header className="site-header">
      <div className="header-inner">
        <button
          id="brand-home-btn"
          type="button"
          className="brand-btn"
          onClick={onGoHome}
          aria-label="ClaroPDF Home"
        >
          <span className="brand-mark">
            <FileText size={19} strokeWidth={2.4} />
          </span>
          <span className="brand-name">
            Claro<span>PDF</span>
          </span>
        </button>

        <nav className="header-nav" aria-label="Main tools">
          {featuredTools.map((tool) => (
            <button
              key={tool.id}
              id={`nav-${tool.id}`}
              type="button"
              className={`nav-link ${activeToolId === tool.id ? 'active' : ''}`}
              onClick={() => onSelectTool(tool.id)}
            >
              {tool.title}
            </button>
          ))}
          <button
            id="nav-all-tools"
            type="button"
            className={`nav-link ${!activeToolId ? 'active' : ''}`}
            onClick={onGoHome}
            style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
          >
            <Grid2x2 size={14} />
            {t.allToolsNav} ({TOOLS.length})
          </button>
        </nav>

        <div className="header-controls">
          <button
            id="lang-toggle-btn"
            type="button"
            className="utility-btn"
            onClick={onToggleLang}
            title={lang === 'es' ? 'Switch to English' : 'Cambiar a Español'}
            aria-label="Cambiar idioma"
          >
            <Globe size={14} />
            <span>{lang.toUpperCase()}</span>
          </button>

          <button
            id="theme-toggle-btn"
            type="button"
            className="utility-btn"
            onClick={onToggleTheme}
            title={theme === 'dark' ? 'Cambiar a tema claro' : 'Cambiar a tema oscuro'}
            aria-label="Cambiar tema claro u oscuro"
          >
            {theme === 'dark' ? <Sun size={15} /> : <Moon size={15} />}
          </button>

          <div
            id="backend-status-badge"
            className="privacy-badge"
            title={
              proActive
                ? 'Ghostscript · LibreOffice · Tesseract OCR · qpdf AES-256'
                : '100% client-side processing'
            }
          >
            {proActive ? (
              <Server size={14} strokeWidth={2.2} />
            ) : (
              <ShieldCheck size={15} strokeWidth={2.2} />
            )}
            <span>{proActive ? t.proConnected : t.localOnly}</span>
          </div>
        </div>
      </div>
    </header>
  );
}

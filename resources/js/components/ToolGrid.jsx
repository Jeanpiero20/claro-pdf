import { useMemo, useState } from 'react';
import { ArrowRight, Lock, Search, Sparkles, Zap } from 'lucide-react';
import { TOOL_CATEGORIES, TOOLS } from '../data/tools';
import { UI_TEXT, localizeTool } from '../i18n/translations';
import ToolIcon from './ToolIcon';

export default function ToolGrid({ lang = 'es', onSelectTool }) {
  const [activeCategory, setActiveCategory] = useState('all');
  const [query, setQuery] = useState('');
  const t = UI_TEXT[lang] || UI_TEXT.es;

  const localizedTools = useMemo(
    () => TOOLS.map((tool) => localizeTool(tool, lang)),
    [lang]
  );

  const filteredTools = useMemo(() => {
    const q = query.trim().toLowerCase();
    return localizedTools.filter((tool) => {
      const matchesCat = activeCategory === 'all' || tool.category === activeCategory;
      const matchesQuery =
        !q ||
        tool.title.toLowerCase().includes(q) ||
        tool.shortDesc.toLowerCase().includes(q) ||
        tool.categoryLabel.toLowerCase().includes(q) ||
        tool.id.toLowerCase().includes(q);
      return matchesCat && matchesQuery;
    });
  }, [localizedTools, activeCategory, query]);

  return (
    <main className="home-main">
      <section className="hero">
        <h1>{t.heroTitle}</h1>
        <p>{t.heroSubtitle}</p>
      </section>

      <section aria-label={t.categories.all}>
        <div className="catalog-controls">
          <div className="filter-tabs" role="tablist" aria-label="Filter by category">
            {TOOL_CATEGORIES.map((cat) => (
              <button
                key={cat.id}
                id={`filter-${cat.id}`}
                type="button"
                role="tab"
                aria-selected={activeCategory === cat.id}
                className={`filter-tab ${activeCategory === cat.id ? 'active' : ''}`}
                onClick={() => setActiveCategory(cat.id)}
              >
                {t.categories[cat.id] || cat.label}
              </button>
            ))}
          </div>

          <div className="search-box">
            <Search size={16} />
            <input
              id="tool-search-input"
              type="search"
              className="search-input"
              placeholder={t.searchPlaceholder}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              aria-label={t.searchPlaceholder}
            />
          </div>
        </div>

        <div className="tools-grid">
          {filteredTools.map((tool) => (
            <button
              key={tool.id}
              id={`tool-card-${tool.id}`}
              type="button"
              className="tool-card"
              onClick={() => onSelectTool(tool.id)}
            >
              <div className="tool-card-top">
                <span
                  className="tool-icon-box"
                  style={{ backgroundColor: tool.softBg, color: tool.color }}
                >
                  <ToolIcon name={tool.icon} size={24} />
                </span>
                <span className="tool-cat-label">{tool.categoryLabel}</span>
              </div>
              <h2>{tool.title}</h2>
              <p>{tool.shortDesc}</p>
              <span className="tool-card-cta">
                {t.openTool} <ArrowRight size={15} />
              </span>
            </button>
          ))}
        </div>

        {filteredTools.length === 0 && (
          <div className="loading-box">
            <p>
              {t.noResults} «{query}».
            </p>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => {
                setQuery('');
                setActiveCategory('all');
              }}
            >
              {t.showAll}
            </button>
          </div>
        )}
      </section>

      <section className="trust-strip" aria-label="ClaroPDF features">
        <div className="trust-item">
          <span className="trust-icon">
            <Lock size={18} />
          </span>
          <div>
            <h3>{t.trust1Title}</h3>
            <p>{t.trust1Desc}</p>
          </div>
        </div>

        <div className="trust-item">
          <span className="trust-icon">
            <Zap size={18} />
          </span>
          <div>
            <h3>{t.trust2Title}</h3>
            <p>{t.trust2Desc}</p>
          </div>
        </div>

        <div className="trust-item">
          <span className="trust-icon">
            <Sparkles size={18} />
          </span>
          <div>
            <h3>{t.trust3Title}</h3>
            <p>{t.trust3Desc}</p>
          </div>
        </div>
      </section>
    </main>
  );
}

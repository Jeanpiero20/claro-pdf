import { useEffect } from 'react';
import { CheckCircle2, Download, FileText, RotateCcw } from 'lucide-react';
import { TOOLS } from '../data/tools';
import { formatBytes, triggerDownload } from '../utils/pdfEngine';
import ToolIcon from './ToolIcon';

export default function ResultView({
  result,
  currentToolId,
  onReset,
  onChainToTool,
}) {
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'instant' });
  }, []);

  const chainableTools = result.isPdf
    ? TOOLS.filter((t) => t.acceptsChainedPdf && t.quickChain && t.id !== currentToolId).slice(0, 6)
    : [];

  return (
    <div className="result-stage">
      <div className="result-card" id="result-card">
        <div className="result-icon">
          <CheckCircle2 size={32} strokeWidth={2.2} />
        </div>

        <h2>¡Tu archivo está listo!</h2>
        <p className="result-summary">{result.summary}</p>

        {result.savings && result.savings.savedPercent > 0 && (
          <div className="savings-pill">
            −{result.savings.savedPercent}% más ligero ·{' '}
            {formatBytes(result.savings.originalSize)} → {formatBytes(result.savings.outputSize)}
          </div>
        )}

        <div className="result-file-pill">
          <FileText size={16} />
          <span>{result.filename}</span>
          <span className="mono-chip">{formatBytes(result.blob.size)}</span>
        </div>

        <div className="result-actions">
          <button
            id="download-result-btn"
            type="button"
            className="btn btn-primary btn-lg"
            onClick={() => triggerDownload(result.blob, result.filename)}
          >
            <Download size={18} />
            Descargar archivo
          </button>

          <button
            id="process-another-btn"
            type="button"
            className="btn btn-secondary"
            onClick={onReset}
          >
            <RotateCcw size={16} />
            Procesar otro
          </button>
        </div>

        {chainableTools.length > 0 && (
          <div className="chain-section">
            <h3>Continuar con este PDF en otra herramienta</h3>
            <div className="chain-grid">
              {chainableTools.map((tool) => (
                <button
                  key={tool.id}
                  id={`chain-${tool.id}`}
                  type="button"
                  className="chain-btn"
                  onClick={() => {
                    const nextFile = new File([result.blob], result.filename, {
                      type: 'application/pdf',
                    });
                    onChainToTool(tool.id, nextFile);
                  }}
                >
                  <span style={{ color: tool.color, display: 'inline-flex' }}>
                    <ToolIcon name={tool.icon} size={17} />
                  </span>
                  <span>{tool.title}</span>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

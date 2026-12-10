import { useRef, useState } from 'react';
import { Loader2, Sparkles, Upload } from 'lucide-react';
import ToolIcon from './ToolIcon';

export default function Dropzone({
  tool,
  onFilesSelected,
  onLoadSample,
  sampleLabel = 'Cargar archivo de ejemplo',
  loadingSample = false,
}) {
  const inputRef = useRef(null);
  const [dragging, setDragging] = useState(false);

  const handleFiles = (fileList) => {
    const arr = Array.from(fileList || []);
    if (arr.length) onFilesSelected(arr);
  };

  return (
    <div className="dropzone-stage">
      <div
        id="file-dropzone"
        className={`dropzone-card ${dragging ? 'dragging' : ''}`}
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={(e) => {
          e.preventDefault();
          setDragging(false);
        }}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          handleFiles(e.dataTransfer.files);
        }}
      >
        <div
          className="dropzone-icon"
          style={{ backgroundColor: tool.softBg, color: tool.color }}
        >
          <ToolIcon name={tool.icon} size={30} />
        </div>

        <h2>{tool.dropTitle}</h2>
        <p className="dropzone-subtitle">{tool.dropSubtitle}</p>

        <input
          ref={inputRef}
          id="file-upload-input"
          type="file"
          accept={tool.accept}
          multiple={tool.multiple}
          style={{ display: 'none' }}
          onChange={(e) => {
            handleFiles(e.target.files);
            e.target.value = '';
          }}
        />

        <div className="dropzone-actions">
          <button
            id="select-files-btn"
            type="button"
            className="btn btn-primary btn-lg"
            onClick={() => inputRef.current?.click()}
          >
            <Upload size={18} />
            {tool.multiple ? 'Seleccionar archivos' : 'Seleccionar archivo'}
          </button>
          <span className="dropzone-hint">
            o arrastra y suelta aquí · Procesamiento local y privado
          </span>
        </div>

        {onLoadSample && (
          <div className="sample-divider">
            <span>¿Solo quieres probarlo ahora?</span>
            <button
              id="load-sample-btn"
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={loadingSample}
              onClick={onLoadSample}
            >
              {loadingSample ? (
                <Loader2 size={14} className="spin" />
              ) : (
                <Sparkles size={14} />
              )}
              {sampleLabel}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

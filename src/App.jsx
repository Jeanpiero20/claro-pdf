import { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, AlertCircle, CheckCircle2 } from 'lucide-react';
import Header from './components/Header';
import ToolGrid from './components/ToolGrid';
import ToolIcon from './components/ToolIcon';
import MergeTool from './components/tools/MergeTool';
import SplitTool from './components/tools/SplitTool';
import OrganizeTool from './components/tools/OrganizeTool';
import CompressTool from './components/tools/CompressTool';
import OcrTool from './components/tools/OcrTool';
import OfficeToPdfTool from './components/tools/OfficeToPdfTool';
import PdfToWordTool from './components/tools/PdfToWordTool';
import ServerPdfTool from './components/tools/ServerPdfTool';
import HtmlToPdfTool from './components/tools/HtmlToPdfTool';
import PdfToMarkdownTool from './components/tools/PdfToMarkdownTool';
import ImagesToPdfTool from './components/tools/ImagesToPdfTool';
import PdfToImagesTool from './components/tools/PdfToImagesTool';
import ExtractTextTool from './components/tools/ExtractTextTool';
import SignTool from './components/tools/SignTool';
import PageNumbersTool from './components/tools/PageNumbersTool';
import SecurityTool from './components/tools/SecurityTool';
import CropTool from './components/tools/CropTool';
import RedactTool from './components/tools/RedactTool';
import EditPdfTool from './components/tools/EditPdfTool';
import CompareTool from './components/tools/CompareTool';
import ScanToPdfTool from './components/tools/ScanToPdfTool';
import ScanToExcelTool from './components/tools/ScanToExcelTool';
import HeaderFooterTool from './components/tools/HeaderFooterTool';
import BatesTool from './components/tools/BatesTool';
import MetadataTool from './components/tools/MetadataTool';
import NupTool from './components/tools/NupTool';
import FlattenTool from './components/tools/FlattenTool';
import CreatePdfTool from './components/tools/CreatePdfTool';
import { getToolById } from './data/tools';
import { UI_TEXT, localizeTool } from './i18n/translations';
import { checkBackendHealth } from './utils/apiClient';

function readToolFromHash() {
  const raw = window.location.hash.replace(/^#\/?/, '').trim();
  return getToolById(raw) ? raw : null;
}

function getInitialTheme() {
  const saved = localStorage.getItem('claropdf-theme');
  if (saved === 'dark' || saved === 'light') return saved;
  return 'light';
}

function getInitialLang() {
  const saved = localStorage.getItem('claropdf-lang');
  if (saved === 'es' || saved === 'en') return saved;
  return 'es';
}

export default function App() {
  const [activeToolId, setActiveToolId] = useState(readToolFromHash);
  const [chainedFile, setChainedFile] = useState(null);
  const [backendStatus, setBackendStatus] = useState({ online: false, engines: {} });
  const [theme, setTheme] = useState(getInitialTheme);
  const [lang, setLang] = useState(getInitialLang);
  const [toast, setToast] = useState(null);

  const t = UI_TEXT[lang] || UI_TEXT.es;

  const notify = useCallback((message, type = 'info') => {
    setToast({ message, type });
  }, []);

  useEffect(() => {
    checkBackendHealth().then(setBackendStatus);
  }, []);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem('claropdf-theme', theme);
  }, [theme]);

  useEffect(() => {
    document.documentElement.lang = lang;
    localStorage.setItem('claropdf-lang', lang);
  }, [lang]);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 4000);
    return () => clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    const onHashChange = () => {
      setActiveToolId(readToolFromHash());
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  const rawTool = getToolById(activeToolId);
  const activeTool = rawTool ? localizeTool(rawTool, lang) : null;

  useEffect(() => {
    const metaDesc = document.querySelector('meta[name="description"]');
    if (activeTool) {
      document.title = `${activeTool.title} — ClaroPDF`;
      if (metaDesc) metaDesc.setAttribute('content', activeTool.shortDesc);
    } else {
      document.title = t.siteTitle;
      if (metaDesc) metaDesc.setAttribute('content', t.siteDescription);
    }
  }, [activeTool, t]);

  const navigateToTool = (toolId, handoffFile = null) => {
    setChainedFile(handoffFile);
    setActiveToolId(toolId);
    window.location.hash = toolId ? `/${toolId}` : '';
    window.scrollTo({ top: 0, behavior: 'instant' });
  };

  const renderActiveWorkspace = () => {
    if (!activeTool) return null;
    const sharedProps = {
      tool: activeTool,
      backendStatus,
      initialFile: chainedFile,
      onConsumeInitial: () => setChainedFile(null),
      onChainToTool: (nextToolId, file) => navigateToTool(nextToolId, file),
      notify,
    };

    switch (activeTool.id) {
      case 'unir-pdf':
        return <MergeTool {...sharedProps} />;
      case 'dividir-pdf':
        return <SplitTool {...sharedProps} />;
      case 'organizar-pdf':
      case 'rotar-pdf':
        return <OrganizeTool key={activeTool.id} {...sharedProps} />;
      case 'comprimir-pdf':
        return <CompressTool {...sharedProps} />;
      case 'ocr-pdf':
        return <OcrTool {...sharedProps} />;
      case 'word-a-pdf':
      case 'excel-a-pdf':
      case 'ppt-a-pdf':
        return <OfficeToPdfTool key={activeTool.id} {...sharedProps} />;
      case 'pdf-a-word':
        return <PdfToWordTool {...sharedProps} />;
      case 'pdf-a-ppt':
      case 'pdf-a-excel':
      case 'pdf-a-pdfa':
      case 'reparar-pdf':
      case 'extraer-imagenes':
      case 'escala-grises':
        return <ServerPdfTool key={activeTool.id} {...sharedProps} />;
      case 'ocr-a-excel':
        return <ScanToExcelTool {...sharedProps} />;
      case 'html-a-pdf':
        return <HtmlToPdfTool {...sharedProps} />;
      case 'pdf-a-markdown':
        return <PdfToMarkdownTool {...sharedProps} />;
      case 'imagen-a-pdf':
        return <ImagesToPdfTool {...sharedProps} />;
      case 'pdf-a-jpg':
        return <PdfToImagesTool {...sharedProps} />;
      case 'pdf-a-texto':
        return <ExtractTextTool {...sharedProps} />;
      case 'firmar-pdf':
        return <SignTool {...sharedProps} />;
      case 'numerar-pdf':
        return <PageNumbersTool {...sharedProps} />;
      case 'proteger-pdf':
      case 'desbloquear-pdf':
        return <SecurityTool key={activeTool.id} {...sharedProps} />;
      case 'recortar-pdf':
        return <CropTool {...sharedProps} />;
      case 'censurar-pdf':
        return <RedactTool {...sharedProps} />;
      case 'editar-pdf':
        return <EditPdfTool {...sharedProps} />;
      case 'comparar-pdf':
        return <CompareTool {...sharedProps} />;
      case 'escanear-pdf':
        return <ScanToPdfTool {...sharedProps} />;
      case 'crear-pdf':
        return <CreatePdfTool {...sharedProps} />;
      case 'encabezado-pie':
        return <HeaderFooterTool {...sharedProps} />;
      case 'numeracion-bates':
        return <BatesTool {...sharedProps} />;
      case 'metadatos-pdf':
        return <MetadataTool {...sharedProps} />;
      case 'paginas-por-hoja':
        return <NupTool {...sharedProps} />;
      case 'aplanar-pdf':
        return <FlattenTool {...sharedProps} />;
      default:
        return null;
    }
  };

  return (
    <div className="app-shell">
      <Header
        activeToolId={activeToolId}
        backendStatus={backendStatus}
        theme={theme}
        onToggleTheme={() => setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'))}
        lang={lang}
        onToggleLang={() => setLang((prev) => (prev === 'es' ? 'en' : 'es'))}
        onSelectTool={(id) => navigateToTool(id)}
        onGoHome={() => navigateToTool(null)}
      />

      {!activeTool ? (
        <ToolGrid lang={lang} onSelectTool={(id) => navigateToTool(id)} />
      ) : (
        <main className="tool-page">
          <div className="tool-topbar">
            <div className="tool-topbar-inner">
              <div className="tool-breadcrumb">
                <button
                  id="back-to-tools-btn"
                  type="button"
                  className="back-btn"
                  onClick={() => navigateToTool(null)}
                >
                  <ArrowLeft size={14} />
                  {t.backToTools}
                </button>

                <div className="tool-heading-group">
                  <span
                    className="tool-heading-icon"
                    style={{ backgroundColor: activeTool.softBg, color: activeTool.color }}
                  >
                    <ToolIcon name={activeTool.icon} size={17} />
                  </span>
                  <h1>{activeTool.title}</h1>
                </div>
              </div>
            </div>
          </div>

          {renderActiveWorkspace()}
        </main>
      )}

      {!activeTool && (
        <footer className="site-footer">
          <div className="footer-inner">
            <span>
              <strong>ClaroPDF</strong> · {t.footerLeft}
            </span>
            <span>{t.footerRight}</span>
          </div>
        </footer>
      )}

      {toast && (
        <div className={`toast ${toast.type === 'error' ? 'error' : ''}`} role="status">
          {toast.type === 'error' ? <AlertCircle size={17} /> : <CheckCircle2 size={17} />}
          <span>{toast.message}</span>
        </div>
      )}
    </div>
  );
}

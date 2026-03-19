import React, { useState, useRef, useEffect, useCallback } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorker from 'pdfjs-dist/build/pdf.worker.mjs?url';
import { PDFDocument, rgb, StandardFonts } from 'pdf-lib';
import { Upload, Download, Edit3, Save, X, ChevronLeft, ChevronRight, Loader2 } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';

// Set up the worker for pdfjs
pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorker;

interface TextChange {
  id: string;
  pageIndex: number;
  x: number;
  y: number;
  originalText: string;
  newText: string;
  width: number;
  height: number;
  fontSize: number;
  fontFamily: string;
}

export default function PdfEditor() {
  const [pdfFile, setPdfFile] = useState<File | null>(null);
  const [pdfDoc, setPdfDoc] = useState<pdfjsLib.PDFDocumentProxy | null>(null);
  const [numPages, setNumPages] = useState(0);
  const [currentPage, setCurrentPage] = useState(1);
  const [loading, setLoading] = useState(false);
  const [textChanges, setTextChanges] = useState<TextChange[]>([]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [scale, setScale] = useState(1.5);
  const [textItems, setTextItems] = useState<any[]>([]);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  const onFileChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (file && file.type === 'application/pdf') {
      setPdfFile(file);
      loadPdf(file);
    }
  };

  const loadPdf = async (file: File) => {
    setLoading(true);
    try {
      const arrayBuffer = await file.arrayBuffer();
      const loadingTask = pdfjsLib.getDocument({ data: arrayBuffer });
      const pdf = await loadingTask.promise;
      setPdfDoc(pdf);
      setNumPages(pdf.numPages);
      setCurrentPage(1);
      setTextChanges([]);
    } catch (error) {
      console.error('Error loading PDF:', error);
      alert('Failed to load PDF. Please try another file.');
    } finally {
      setLoading(false);
    }
  };

  const [selection, setSelection] = useState<{ text: string; rect: DOMRect } | null>(null);

  const handleSelectionChange = useCallback(() => {
    const sel = window.getSelection();
    if (sel && sel.rangeCount > 0 && sel.toString().trim().length > 0) {
      const range = sel.getRangeAt(0);
      const rect = range.getBoundingClientRect();
      setSelection({ text: sel.toString(), rect });
    } else {
      setSelection(null);
    }
  }, []);

  useEffect(() => {
    document.addEventListener('selectionchange', handleSelectionChange);
    return () => document.removeEventListener('selectionchange', handleSelectionChange);
  }, [handleSelectionChange]);

  const renderPage = useCallback(async (pageNumber: number) => {
    if (!pdfDoc || !canvasRef.current || !containerRef.current) return;

    const page = await pdfDoc.getPage(pageNumber);
    const viewport = page.getViewport({ scale });
    const canvas = canvasRef.current;
    const context = canvas.getContext('2d');

    if (!context) return;

    canvas.height = viewport.height;
    canvas.width = viewport.width;

    const renderContext = {
      canvasContext: context,
      viewport: viewport,
    };

    await page.render(renderContext).promise;

    // Clear existing text layer if any
    const textLayerDiv = containerRef.current.querySelector('.textLayer');
    if (textLayerDiv) textLayerDiv.remove();

    // Create new text layer
    const newTextLayerDiv = document.createElement('div');
    newTextLayerDiv.className = 'textLayer';
    newTextLayerDiv.style.width = `${viewport.width}px`;
    newTextLayerDiv.style.height = `${viewport.height}px`;
    newTextLayerDiv.style.position = 'absolute';
    newTextLayerDiv.style.top = '0';
    newTextLayerDiv.style.left = '0';
    newTextLayerDiv.style.opacity = '1';
    newTextLayerDiv.style.lineHeight = '1';
    newTextLayerDiv.style.pointerEvents = 'auto';
    
    // Add CSS for text layer spans to be transparent but selectable
    const style = document.createElement('style');
    style.textContent = `
      .textLayer {
        color: transparent;
        font-family: sans-serif;
        transform-origin: 0 0;
      }
      .textLayer span {
        color: transparent;
        position: absolute;
        white-space: pre;
        cursor: text;
        transform-origin: 0% 0%;
      }
      .textLayer span::selection {
        background: rgba(0, 0, 255, 0.2);
      }
    `;
    newTextLayerDiv.appendChild(style);
    
    canvas.parentElement?.appendChild(newTextLayerDiv);

    const textContent = await page.getTextContent();
    
    const textLayer = new pdfjsLib.TextLayer({
      textContentSource: textContent,
      container: newTextLayerDiv,
      viewport: viewport,
    });
    await textLayer.render();

    const items = textContent.items.map((item: any) => {
      const tx = pdfjsLib.Util.transform(viewport.transform, item.transform);
      return {
        ...item,
        x: tx[4],
        y: tx[5],
        width: item.width * scale,
        height: item.height * scale,
        fontSize: Math.sqrt(item.transform[0] ** 2 + item.transform[1] ** 2) * scale,
      };
    });
    
    setTextItems(items);
  }, [pdfDoc, scale]);

  useEffect(() => {
    if (pdfDoc) {
      renderPage(currentPage);
    }
    return () => {
      const textLayer = containerRef.current?.querySelector('.textLayer');
      if (textLayer) textLayer.remove();
    };
  }, [pdfDoc, currentPage, renderPage]);

  const handleTextClick = (item: any) => {
    const id = `${currentPage}-${item.x}-${item.y}`;
    const existingChange = textChanges.find(c => c.id === id);
    
    if (!existingChange) {
      const newChange: TextChange = {
        id,
        pageIndex: currentPage - 1,
        x: item.x,
        y: item.y,
        originalText: item.str,
        newText: item.str,
        width: item.width,
        height: item.height,
        fontSize: item.fontSize,
        fontFamily: item.fontName,
      };
      setTextChanges([...textChanges, newChange]);
    }
    setEditingId(id);
  };

  const handleTextChange = (id: string, value: string) => {
    setTextChanges(textChanges.map(c => 
      c.id === id ? { ...c, newText: value } : c
    ));
  };

  const savePdf = async () => {
    if (!pdfFile || !pdfDoc) return;
    setLoading(true);
    try {
      const existingPdfBytes = await pdfFile.arrayBuffer();
      const pdfLibDoc = await PDFDocument.load(existingPdfBytes);
      const helveticaFont = await pdfLibDoc.embedFont(StandardFonts.Helvetica);
      const pages = pdfLibDoc.getPages();

      for (const change of textChanges) {
        if (change.newText === change.originalText) continue;

        const page = pages[change.pageIndex];
        const { height } = page.getSize();
        
        // Get original viewport to convert coordinates accurately
        const pdfPage = await pdfDoc.getPage(change.pageIndex + 1);
        const viewport = pdfPage.getViewport({ scale: 1 });
        
        // Convert canvas coordinates back to PDF points
        // change.x and change.y are in canvas pixels at current 'scale'
        // We need to invert the scaling
        const pdfX = change.x / scale;
        const pdfY = height - (change.y / scale); // PDF Y is from bottom

        // Draw a white rectangle to "erase" old text
        // We use a slightly larger area to ensure coverage
        page.drawRectangle({
          x: pdfX,
          y: pdfY - (change.fontSize / scale) * 0.1,
          width: (change.width / scale) * 1.1,
          height: (change.fontSize / scale) * 1.1,
          color: rgb(1, 1, 1),
        });

        // Draw new text
        page.drawText(change.newText, {
          x: pdfX,
          y: pdfY,
          size: change.fontSize / scale,
          font: helveticaFont,
          color: rgb(0, 0, 0),
        });
      }

      const pdfBytes = await pdfLibDoc.save();
      const blob = new Blob([pdfBytes], { type: 'application/pdf' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `edited_${pdfFile.name}`;
      link.click();
      URL.revokeObjectURL(url);
    } catch (error) {
      console.error('Error saving PDF:', error);
      alert('Failed to save PDF.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex flex-col h-screen bg-zinc-50 font-sans text-zinc-900">
      {/* Header */}
      <header className="flex items-center justify-between px-6 py-4 bg-white border-b border-zinc-200 shadow-sm">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 bg-indigo-600 rounded-xl flex items-center justify-center text-white">
            <Edit3 size={20} />
          </div>
          <div>
            <h1 className="text-lg font-semibold tracking-tight">PDF Editor Pro</h1>
            <p className="text-xs text-zinc-500 font-medium uppercase tracking-wider">Online Document Tool</p>
          </div>
        </div>

        <div className="flex items-center gap-3">
          {!pdfFile ? (
            <label className="flex items-center gap-2 px-4 py-2 bg-indigo-600 text-white rounded-lg cursor-pointer hover:bg-indigo-700 transition-colors shadow-sm">
              <Upload size={18} />
              <span className="text-sm font-medium">Upload PDF</span>
              <input type="file" accept=".pdf" className="hidden" onChange={onFileChange} />
            </label>
          ) : (
            <>
              <button 
                onClick={() => setPdfFile(null)}
                className="flex items-center gap-2 px-4 py-2 text-zinc-600 hover:bg-zinc-100 rounded-lg transition-colors text-sm font-medium"
              >
                <X size={18} />
                Close
              </button>
              <button 
                onClick={savePdf}
                disabled={loading}
                className="flex items-center gap-2 px-4 py-2 bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 transition-colors shadow-sm text-sm font-medium disabled:opacity-50"
              >
                {loading ? <Loader2 className="animate-spin" size={18} /> : <Download size={18} />}
                Download
              </button>
            </>
          )}
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 overflow-hidden flex flex-col">
        {!pdfFile ? (
          <div className="flex-1 flex items-center justify-center p-6">
            <motion.div 
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              className="max-w-md w-full text-center p-12 bg-white rounded-3xl border border-zinc-200 shadow-xl"
            >
              <div className="w-20 h-20 bg-indigo-50 text-indigo-600 rounded-full flex items-center justify-center mx-auto mb-6">
                <Upload size={40} />
              </div>
              <h2 className="text-2xl font-bold mb-2">Ready to edit?</h2>
              <p className="text-zinc-500 mb-8">Upload any PDF file to start editing text directly in your browser.</p>
              <label className="inline-flex items-center gap-2 px-8 py-4 bg-indigo-600 text-white rounded-2xl cursor-pointer hover:bg-indigo-700 transition-all hover:scale-105 shadow-lg shadow-indigo-200 text-lg font-semibold">
                Select File
                <input type="file" accept=".pdf" className="hidden" onChange={onFileChange} />
              </label>
            </motion.div>
          </div>
        ) : (
          <div className="flex-1 flex overflow-hidden">
            {/* Sidebar / Controls */}
            <div className="w-64 bg-white border-r border-zinc-200 p-6 flex flex-col gap-6">
              <div>
                <h3 className="text-xs font-bold text-zinc-400 uppercase tracking-widest mb-4">Navigation</h3>
                <div className="flex items-center justify-between bg-zinc-50 p-3 rounded-xl border border-zinc-100">
                  <button 
                    onClick={() => setCurrentPage(Math.max(1, currentPage - 1))}
                    disabled={currentPage === 1}
                    className="p-1 hover:bg-white rounded-lg transition-colors disabled:opacity-30"
                  >
                    <ChevronLeft size={20} />
                  </button>
                  <span className="text-sm font-bold">
                    {currentPage} <span className="text-zinc-400 font-normal">/ {numPages}</span>
                  </span>
                  <button 
                    onClick={() => setCurrentPage(Math.min(numPages, currentPage + 1))}
                    disabled={currentPage === numPages}
                    className="p-1 hover:bg-white rounded-lg transition-colors disabled:opacity-30"
                  >
                    <ChevronRight size={20} />
                  </button>
                </div>
              </div>

              <div>
                <h3 className="text-xs font-bold text-zinc-400 uppercase tracking-widest mb-4">Zoom</h3>
                <div className="flex items-center gap-4">
                  <input 
                    type="range" 
                    min="0.5" 
                    max="3" 
                    step="0.1" 
                    value={scale} 
                    onChange={(e) => setScale(parseFloat(e.target.value))}
                    className="flex-1 accent-indigo-600"
                  />
                  <span className="text-xs font-bold w-10">{Math.round(scale * 100)}%</span>
                </div>
              </div>

              <div className="flex-1 flex flex-col gap-6">
                <div>
                  <h3 className="text-xs font-bold text-zinc-400 uppercase tracking-widest mb-4">Changes ({textChanges.filter(c => c.newText !== c.originalText).length})</h3>
                  <div className="space-y-3 overflow-y-auto max-h-[300px] pr-2">
                    {textChanges.filter(c => c.newText !== c.originalText).map((change) => (
                      <div key={change.id} className="p-3 bg-indigo-50 rounded-xl border border-indigo-100 text-[10px]">
                        <p className="text-zinc-400 line-through mb-1 truncate">{change.originalText}</p>
                        <p className="font-bold text-indigo-700 truncate">{change.newText}</p>
                      </div>
                    ))}
                    {textChanges.filter(c => c.newText !== c.originalText).length === 0 && (
                      <p className="text-xs text-zinc-400 italic">No changes yet. Click on any text to edit.</p>
                    )}
                  </div>
                </div>

                {textChanges.some(c => c.newText !== c.originalText) && (
                  <button 
                    onClick={() => setTextChanges([])}
                    className="w-full py-2 text-xs font-bold text-red-500 hover:bg-red-50 rounded-lg transition-colors border border-red-100"
                  >
                    Clear All Changes
                  </button>
                )}
              </div>
            </div>

            {/* Editor Area */}
            <div className="flex-1 bg-zinc-100 overflow-auto p-8 flex justify-center relative" ref={containerRef}>
              <div className="relative shadow-2xl bg-white h-fit" style={{ width: canvasRef.current?.width }}>
                <canvas ref={canvasRef} className="block" />
                
                {/* Text Overlay Layer */}
                <div className="absolute inset-0 pointer-events-none overflow-hidden">
                  {textItems.map((item, idx) => {
                    const id = `${currentPage}-${item.x}-${item.y}`;
                    const change = textChanges.find(c => c.id === id);
                    const isEditing = editingId === id;

                    return (
                      <div
                        key={idx}
                        className="absolute pointer-events-auto cursor-text hover:bg-indigo-500/10 transition-colors group"
                        style={{
                          left: item.x,
                          top: item.y - item.fontSize,
                          width: item.width || 10,
                          height: item.fontSize,
                        }}
                        onClick={() => handleTextClick(item)}
                      >
                        {isEditing ? (
                          <input
                            autoFocus
                            className="absolute inset-0 bg-white border-2 border-indigo-500 outline-none px-1 shadow-lg z-10"
                            style={{ fontSize: item.fontSize, lineHeight: 1 }}
                            value={change?.newText || item.str}
                            onChange={(e) => handleTextChange(id, e.target.value)}
                            onBlur={() => setEditingId(null)}
                            onKeyDown={(e) => e.key === 'Enter' && setEditingId(null)}
                          />
                        ) : change && change.newText !== change.originalText ? (
                          <div 
                            className="absolute inset-0 bg-white text-indigo-600 font-bold flex items-center"
                            style={{ fontSize: item.fontSize, lineHeight: 1 }}
                          >
                            {change.newText}
                          </div>
                        ) : null}
                      </div>
                    );
                  })}
                </div>

                {/* Floating Selection Toolbar */}
                <AnimatePresence>
                  {selection && !editingId && (
                    <motion.div
                      initial={{ opacity: 0, scale: 0.9, y: 10 }}
                      animate={{ opacity: 1, scale: 1, y: 0 }}
                      exit={{ opacity: 0, scale: 0.9, y: 10 }}
                      className="fixed z-50 bg-zinc-900 text-white px-3 py-2 rounded-xl shadow-2xl flex items-center gap-3 border border-zinc-800"
                      style={{
                        left: selection.rect.left + selection.rect.width / 2,
                        top: selection.rect.top - 50,
                        transform: 'translateX(-50%)',
                      }}
                    >
                      <span className="text-[10px] font-bold text-zinc-400 uppercase tracking-widest border-r border-zinc-800 pr-3">Selected</span>
                      <button 
                        onClick={() => {
                          // Find the item that contains this text
                          const item = textItems.find(i => i.str.includes(selection.text));
                          if (item) handleTextClick(item);
                          setSelection(null);
                          window.getSelection()?.removeAllRanges();
                        }}
                        className="flex items-center gap-2 hover:text-indigo-400 transition-colors text-xs font-bold"
                      >
                        <Edit3 size={14} />
                        Edit Line
                      </button>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>

              {loading && (
                <div className="absolute inset-0 bg-white/50 backdrop-blur-sm flex items-center justify-center z-50">
                  <div className="flex flex-col items-center gap-4">
                    <Loader2 className="animate-spin text-indigo-600" size={48} />
                    <p className="font-bold text-zinc-600">Processing PDF...</p>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </main>

      {/* Footer */}
      <footer className="px-6 py-3 bg-white border-t border-zinc-200 flex justify-between items-center text-[10px] font-bold text-zinc-400 uppercase tracking-widest">
        <div>© 2026 PDF Editor Pro</div>
        <div className="flex gap-4">
          <span>Privacy</span>
          <span>Terms</span>
          <span>Support</span>
        </div>
      </footer>
    </div>
  );
}

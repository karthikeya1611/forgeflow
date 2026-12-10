import { useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Code2,
  FileArchive,
  Files,
  FolderOpen,
  Loader2,
  Play,
  UploadCloud,
} from 'lucide-react';
import { formatProjectDateTime } from '../../utils/projectHelpers';

const MAX_ZIP_BYTES = 25 * 1024 * 1024;

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export default function CodeUploadSection({
  projectSelected,
  latestUpload,
  uploading,
  uploadProgress,
  uploadError,
  uploadConfirmation,
  analyzing,
  onUploadFile,
  onStartAnalysis,
}) {
  const fileInputRef = useRef(null);
  const [dragActive, setDragActive] = useState(false);
  const [selectedFile, setSelectedFile] = useState(null);
  const [clientError, setClientError] = useState(null);

  const validateAndUpload = (file) => {
    setClientError(null);
    if (!file) return;

    if (!file.name.toLowerCase().endsWith('.zip')) {
      setClientError('Only .zip archive files are accepted.');
      return;
    }

    if (file.size === 0) {
      setClientError('The selected ZIP archive is empty.');
      return;
    }

    if (file.size > MAX_ZIP_BYTES) {
      setClientError('Archive exceeds the 25 MB maximum upload limit.');
      return;
    }

    setSelectedFile(file);
    onUploadFile(file);
  };

  const handleDrop = (event) => {
    event.preventDefault();
    setDragActive(false);
    if (!projectSelected || uploading) return;
    const file = event.dataTransfer?.files?.[0];
    validateAndUpload(file);
  };

  const inventory = latestUpload?.detected_languages || {};
  const languages = Array.isArray(inventory.languages) ? inventory.languages : [];

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
      {/* Left: ZIP Upload Dropzone */}
      <section
        aria-label="Upload codebase archive"
        className="ff-glass-card rounded-2xl p-5 sm:p-6 lg:col-span-6"
      >
        <div className="mb-4 flex items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-slate-100">
              Upload Project Codebase
            </h3>
            <p className="text-xs text-slate-400">
              Package source code as a .zip archive (max 25 MB)
            </p>
          </div>
          <span className="rounded-lg border border-blue-400/25 bg-blue-500/10 px-2.5 py-1 text-[11px] font-medium text-blue-300">
            ZIP Only
          </span>
        </div>

        <div
          onDragOver={(e) => {
            e.preventDefault();
            if (projectSelected && !uploading) setDragActive(true);
          }}
          onDragLeave={() => setDragActive(false)}
          onDrop={handleDrop}
          className={`flex flex-col items-center justify-center rounded-xl border border-dashed px-6 py-8 text-center transition-all ${
            dragActive
              ? 'border-cyan-400 bg-blue-500/12'
              : 'border-slate-700/80 bg-[#080d1a]/75 hover:border-blue-500/45'
          } ${!projectSelected ? 'opacity-60' : ''}`}
        >
          <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl border border-blue-400/30 bg-gradient-to-br from-blue-500/15 to-violet-500/20 text-cyan-300">
            <UploadCloud className="h-5 w-5" aria-hidden="true" />
          </div>

          <p className="text-sm font-medium text-slate-100">
            Drag and drop your project ZIP here
          </p>
          <p className="mt-1 text-xs text-slate-400">
            Extracts supported source files securely; ignores node_modules,
            .git, dist, and build
          </p>

          <input
            ref={fileInputRef}
            type="file"
            accept=".zip,application/zip"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              validateAndUpload(file);
              e.target.value = '';
            }}
          />

          <button
            type="button"
            disabled={!projectSelected || uploading}
            onClick={() => fileInputRef.current?.click()}
            className="mt-4 inline-flex items-center gap-2 rounded-xl border border-slate-700/80 bg-[#0f172a] px-4 py-2 text-xs font-medium text-slate-100 transition-colors hover:border-blue-400/50 hover:text-white disabled:cursor-not-allowed disabled:opacity-50"
          >
            <FolderOpen className="h-3.5 w-3.5 text-blue-300" aria-hidden="true" />
            Browse Files
          </button>
        </div>

        {/* Selected File & Progress */}
        {selectedFile && (
          <div className="mt-4 rounded-xl border border-slate-800 bg-[#080d1a]/85 p-3.5">
            <div className="flex items-center justify-between gap-3">
              <div className="flex min-w-0 items-center gap-2.5">
                <FileArchive
                  className="h-4 w-4 shrink-0 text-cyan-300"
                  aria-hidden="true"
                />
                <span className="truncate text-xs font-medium text-slate-100">
                  {selectedFile.name}
                </span>
              </div>
              <span className="shrink-0 font-mono text-[11px] text-slate-400">
                {formatBytes(selectedFile.size)}
              </span>
            </div>

            {uploading && (
              <div className="mt-3 space-y-1.5">
                <div className="flex items-center justify-between text-[11px] text-slate-400">
                  <span>Uploading & extracting source files...</span>
                  <span className="font-mono text-cyan-300">
                    {uploadProgress}%
                  </span>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-blue-500 via-indigo-500 to-violet-500 transition-all duration-150"
                    style={{ width: `${uploadProgress}%` }}
                  />
                </div>
              </div>
            )}
          </div>
        )}

        {(clientError || uploadError) && (
          <div
            role="alert"
            className="mt-4 flex items-start gap-2.5 rounded-xl border border-rose-500/35 bg-rose-950/45 px-3.5 py-2.5 text-xs text-rose-200"
          >
            <AlertCircle
              className="mt-0.5 h-4 w-4 shrink-0 text-rose-400"
              aria-hidden="true"
            />
            <span>{clientError || uploadError}</span>
          </div>
        )}

        {uploadConfirmation && !uploading && (
          <div
            role="status"
            className="mt-4 flex items-start gap-2.5 rounded-xl border border-emerald-500/30 bg-emerald-950/40 px-3.5 py-2.5 text-xs text-emerald-200"
          >
            <CheckCircle2
              className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400"
              aria-hidden="true"
            />
            <span>{uploadConfirmation}</span>
          </div>
        )}
      </section>

      {/* Right: Uploaded Codebase Summary & Analyze CTA */}
      <section
        aria-label="Uploaded codebase summary"
        className="ff-glass-card flex flex-col justify-between rounded-2xl p-5 sm:p-6 lg:col-span-6"
      >
        <div>
          <div className="mb-4 flex items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-slate-100">
                Extracted Codebase Inventory
              </h3>
              <p className="text-xs text-slate-400">
                Language breakdown from actual extracted source files
              </p>
            </div>
            {latestUpload && (
              <span className="rounded-lg border border-cyan-400/25 bg-cyan-500/10 px-2.5 py-1 font-mono text-[11px] text-cyan-200">
                Upload #{latestUpload.id}
              </span>
            )}
          </div>

          {!latestUpload ? (
            <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-800 bg-[#080d1a]/60 px-6 py-10 text-center">
              <Files
                className="mb-3 h-7 w-7 text-slate-600"
                aria-hidden="true"
              />
              <p className="text-xs font-medium text-slate-300">
                No codebase uploaded for this project yet
              </p>
              <p className="mt-1 max-w-sm text-xs text-slate-500">
                Upload a ZIP archive to inspect extracted source files, detected
                languages, and run a Semgrep scan.
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              {/* Metrics Row */}
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                <div className="rounded-xl border border-slate-800/80 bg-[#080d1a]/80 p-3">
                  <p className="text-[11px] text-slate-400">Total Files</p>
                  <p className="mt-1 text-lg font-semibold text-slate-100">
                    {latestUpload.total_files}
                  </p>
                </div>
                <div className="rounded-xl border border-slate-800/80 bg-[#080d1a]/80 p-3">
                  <p className="text-[11px] text-slate-400">Supported Files</p>
                  <p className="mt-1 text-lg font-semibold text-cyan-300">
                    {latestUpload.supported_files}
                  </p>
                </div>
                <div className="col-span-2 rounded-xl border border-slate-800/80 bg-[#080d1a]/80 p-3 sm:col-span-1">
                  <p className="text-[11px] text-slate-400">Upload Date</p>
                  <p className="mt-1 truncate text-xs font-medium text-slate-200">
                    {formatProjectDateTime(latestUpload.created_at)}
                  </p>
                </div>
              </div>

              {/* Archive Name */}
              <div className="flex items-center justify-between rounded-xl border border-slate-800/80 bg-[#080d1a]/70 px-3.5 py-2.5 text-xs">
                <span className="truncate font-medium text-slate-200">
                  {latestUpload.original_filename}
                </span>
                <span className="shrink-0 font-mono text-slate-400">
                  {formatBytes(Number(latestUpload.total_size))} extracted
                </span>
              </div>

              {/* Detected Programming Languages */}
              <div>
                <p className="mb-2 text-xs font-medium text-slate-300">
                  Detected Programming Languages
                </p>
                {languages.length === 0 ? (
                  <p className="text-xs text-slate-500">
                    Only configuration files extracted; no programming-language
                    source files detected.
                  </p>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    {languages.map((lang) => (
                      <span
                        key={lang.name}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-blue-400/25 bg-blue-500/10 px-2.5 py-1 text-xs text-slate-200"
                      >
                        <Code2
                          className="h-3.5 w-3.5 text-cyan-300"
                          aria-hidden="true"
                        />
                        <span className="font-medium">{lang.name}</span>
                        <span className="font-mono text-[11px] text-slate-400">
                          {lang.files} ({lang.percentage}%)
                        </span>
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Analyze Code Button */}
        <div className="mt-5 border-t border-slate-800/80 pt-4">
          <button
            type="button"
            disabled={!latestUpload || uploading || analyzing}
            onClick={() => latestUpload && onStartAnalysis(latestUpload.id)}
            className="ff-gradient-btn inline-flex w-full items-center justify-center gap-2 rounded-xl px-5 py-2.5 text-sm font-medium text-white disabled:cursor-not-allowed disabled:opacity-50"
          >
            {analyzing ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <Play className="h-4 w-4 text-cyan-200" aria-hidden="true" />
            )}
            <span>{analyzing ? 'Scanning Codebase...' : 'Analyze Code'}</span>
          </button>
        </div>
      </section>
    </div>
  );
}

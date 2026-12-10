import path from 'node:path';
import { PROGRAMMING_LANGUAGE_EXTENSIONS } from '../config/codeIntelligence.js';

function buildDirectoryTree(filePaths, maxNodes = 250) {
  const root = { name: '.', type: 'directory', children: {} };
  let nodeCount = 0;

  for (const relPath of filePaths) {
    if (nodeCount >= maxNodes) break;
    const segments = relPath.split('/').filter(Boolean);
    let current = root;

    for (let i = 0; i < segments.length; i += 1) {
      const part = segments[i];
      const isFile = i === segments.length - 1;

      if (!current.children[part]) {
        if (nodeCount >= maxNodes) break;
        nodeCount += 1;
        current.children[part] = isFile
          ? { name: part, type: 'file' }
          : { name: part, type: 'directory', children: {} };
      }

      if (!isFile && current.children[part].type === 'directory') {
        current = current.children[part];
      }
    }
  }

  function serialize(node) {
    if (node.type === 'file') {
      return { name: node.name, type: 'file' };
    }
    const children = Object.values(node.children)
      .map(serialize)
      .sort((a, b) => {
        if (a.type !== b.type) return a.type === 'directory' ? -1 : 1;
        return a.name.localeCompare(b.name);
      });
    return { name: node.name, type: 'directory', children };
  }

  return serialize(root).children;
}

export function buildFileInventory(extractedFiles, totalArchiveFiles) {
  const languageCounts = new Map();
  const extensionCounts = new Map();
  const filePaths = [];
  let totalSourceFiles = 0;
  let totalSize = 0;

  for (const file of extractedFiles) {
    totalSize += file.size;
    filePaths.push(file.relativePath);

    const ext = path.extname(file.relativePath).toLowerCase();
    extensionCounts.set(ext, (extensionCounts.get(ext) || 0) + 1);

    const language = PROGRAMMING_LANGUAGE_EXTENSIONS[ext];
    if (language) {
      totalSourceFiles += 1;
      languageCounts.set(language, (languageCounts.get(language) || 0) + 1);
    }
  }

  const languages = Array.from(languageCounts.entries())
    .map(([name, files]) => ({
      name,
      files,
      percentage:
        totalSourceFiles > 0
          ? Math.round((files / totalSourceFiles) * 1000) / 10
          : 0,
    }))
    .sort((a, b) => b.files - a.files || a.name.localeCompare(b.name));

  const extensions = Array.from(extensionCounts.entries())
    .map(([extension, count]) => ({ extension, count }))
    .sort((a, b) => b.count - a.count || a.extension.localeCompare(b.extension));

  const directoryStructure = buildDirectoryTree(filePaths);

  return {
    totalFiles: totalArchiveFiles,
    supportedFiles: extractedFiles.length,
    sourceFiles: totalSourceFiles,
    totalSize,
    languages,
    extensions,
    directoryStructure,
  };
}

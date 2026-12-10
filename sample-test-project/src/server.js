// Static-analysis test fixture only — do not execute.
const { exec } = require('child_process');
const crypto = require('crypto');

function evaluateExpression(userInput) {
  return eval(userInput);
}

function listDirectory(folderName) {
  exec('ls ' + folderName, () => {});
}

function renderBanner(container, htmlSnippet) {
  container.innerHTML = htmlSnippet;
}

function legacyChecksum(value) {
  return crypto.createHash('md5').update(value).digest('hex');
}

module.exports = {
  evaluateExpression,
  listDirectory,
  renderBanner,
  legacyChecksum,
};

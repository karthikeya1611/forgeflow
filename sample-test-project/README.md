# ForgeFlow Sample Test Project (Static Analysis Only)

This small sample project is provided strictly for **testing ForgeFlow's ZIP upload, language detection, and Semgrep Community Edition static analysis integration**.

> **Important:** Do **not** execute the code in `src/`. The patterns below are intentional static-analysis test fixtures and do not represent exploitable vulnerabilities on their own without runtime context.

---

## What Each File Demonstrates

### 1. `src/server.js` (JavaScript)
- Dynamic code evaluation (`eval(userInput)`)
- Non-literal shell execution (`exec("ls " + folderName)`)
- Unescaped DOM HTML assignment (`targetEl.innerHTML = rawMarkup`)
- Insecure weak hash algorithm usage (`crypto.createHash('md5')`)

### 2. `src/utils.py` (Python)
- `subprocess.run(..., shell=True)` with concatenated command input
- `yaml.load(...)` without `SafeLoader`
- `pickle.loads(...)` on untrusted input
- `hashlib.md5(...)` weak hashing

### 3. `package.json` (JSON)
- Configuration file included to verify mixed source + config extraction and language counting (`JavaScript` + `Python`).

---

## Packaging as a ZIP File

### Windows PowerShell

From the `forgeflow` root directory:

```powershell
Compress-Archive -Path sample-test-project\* -DestinationPath sample-test-project.zip -Force
```

### macOS / Linux

```bash
cd sample-test-project
zip -r ../sample-test-project.zip .
```

---

## Uploading into ForgeFlow

1. Open ForgeFlow in your browser (`http://localhost:5173`).
2. Create or select a project in **My Projects**.
3. Open **Code Intelligence** (or click **Upload Codebase** from Project Details).
4. Upload `sample-test-project.zip`.
5. Verify **JavaScript** and **Python** are detected from the extracted source files.
6. Click **Analyze Code** to run Semgrep (`p/security-audit`) locally and inspect the flagged patterns.

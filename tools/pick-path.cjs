'use strict';

const childProcess = require('node:child_process');
const fs = require('node:fs/promises');
const path = require('node:path');

// Never include a caller-provided path in shell or AppleScript source. The
// native helper only selects a path; the publisher still validates it.
const windowsDialog = `
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName System.Windows.Forms
[System.Windows.Forms.Application]::EnableVisualStyles()
if ($env:VR_PICK_FOLDER -eq '1') {
  $dialog = [System.Windows.Forms.FolderBrowserDialog]::new()
  $dialog.Description = $env:VR_PICK_TITLE
  $dialog.ShowNewFolderButton = ($env:VR_PICK_KIND -eq 'archive')
  if ($env:VR_PICK_START) { $dialog.SelectedPath = $env:VR_PICK_START }
} else {
  $dialog = [System.Windows.Forms.OpenFileDialog]::new()
  $dialog.Title = $env:VR_PICK_TITLE
  $dialog.AddExtension = $false
  if ($env:VR_PICK_START) { $dialog.InitialDirectory = $env:VR_PICK_START }
  if ($env:VR_PICK_KIND -eq 'key') {
    $dialog.Filter = 'Signing keys|*.pem;*.key|All files|*.*'
  }
}
try {
  if ($dialog.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) {
    if ($dialog -is [System.Windows.Forms.FolderBrowserDialog]) { [Console]::WriteLine($dialog.SelectedPath) }
    else { [Console]::WriteLine($dialog.FileName) }
  }
} finally { $dialog.Dispose() }
`;

const macDialog = `
on run argv
  set promptText to item 2 of argv
  set startFolder to path to home folder
  if (count of argv) > 2 then set startFolder to POSIX file (item 3 of argv) as alias
  try
    if item 1 of argv is "folder" then
      set chosen to choose folder with prompt promptText default location startFolder
    else
      set chosen to choose file with prompt promptText default location startFolder
    end if
    return POSIX path of chosen
  on error number -128
    return ""
  end try
end run
`;

function runDialog(file, args, env = process.env) {
  return new Promise((resolve, reject) => {
    childProcess.execFile(file, args, { env, windowsHide: true, encoding: 'utf8' }, (error, stdout, stderr) => {
      if (error) {
        if (file === 'zenity' && error.code === 1 && !stderr.trim()) return resolve('');
        const hint = file === 'zenity' ? 'Linux 需安裝 Zenity 並使用圖形桌面。' : '';
        return reject(new Error('無法開啟系統選擇器，請手動輸入路徑。' + hint));
      }
      // Preserve whitespace in file names. Strip only the helper's newline.
      const result = stdout.replace(/\r?\n$/, '');
      if (result && !path.isAbsolute(result)) return reject(new Error('無法辨識選取的路徑，請手動輸入。'));
      resolve(result);
    });
  });
}

async function pickPath(kind, initialDirectory) {
  const titles = {
    source: '選擇遊戲封裝目錄', entry: '選擇遊戲執行檔', key: '選擇發行私鑰',
    archive: '選擇存檔位置，系統會自動建立子目錄', restore: '選擇包含 archive.json 的遊戲存檔目錄'
  };
  if (typeof kind !== 'string' || !Object.hasOwn(titles, kind)) throw new Error('Unknown path picker');
  const title = titles[kind];
  const folder = ['source', 'archive', 'restore'].includes(kind);
  let start = '';
  if (typeof initialDirectory === 'string' && path.isAbsolute(initialDirectory) &&
      (process.platform !== 'win32' || /^[A-Za-z]:[\\/]/.test(initialDirectory))) {
    const stat = await fs.stat(initialDirectory).catch(() => null);
    if (stat?.isDirectory()) start = initialDirectory;
  }

  switch (process.platform) {
    case 'win32':
      return runDialog(path.join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe'),
        ['-NoProfile', '-NonInteractive', '-STA', '-Command', windowsDialog],
        { ...process.env, VR_PICK_KIND: kind, VR_PICK_FOLDER: folder ? '1' : '0', VR_PICK_TITLE: title, VR_PICK_START: start });
    case 'darwin':
      return runDialog('/usr/bin/osascript', ['-e', macDialog, folder ? 'folder' : 'file', title, ...(start ? [start] : [])]);
    case 'linux': {
      const args = ['--file-selection', '--title', title];
      if (folder) args.push('--directory');
      if (start) args.push('--filename', path.join(start, './'));
      return runDialog('zenity', args);
    }
    default:
      throw new Error('此平台不支援系統選擇器，請手動輸入路徑。');
  }
}

module.exports = { pickPath };

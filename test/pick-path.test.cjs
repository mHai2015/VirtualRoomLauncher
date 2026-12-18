'use strict';

const assert = require('node:assert/strict');
const childProcess = require('node:child_process');
const path = require('node:path');
const test = require('node:test');
const { pickPath } = require('../tools/pick-path.cjs');

// Keep CI headless. No real picker, game executable or signing key is used.
test('native pickers pass directories as data and keep Unicode paths intact', async t => {
  const result = path.join(__dirname, '新遊戲', "Night's Run & Dawn");
  let folder;
  const run = t.mock.method(childProcess, 'execFile', (file, args, options, done) => {
    assert.ok(!options.shell);
    if (process.platform === 'win32') {
      assert.equal(options.env.VR_PICK_START, __dirname);
      assert.equal(options.env.VR_PICK_FOLDER, folder ? '1' : '0');
      if (folder) assert.match(args.at(-1), /-is \[System\.Windows\.Forms\.FolderBrowserDialog\].*WriteLine\(\$dialog\.SelectedPath\)/);
      assert.ok(!args.at(-1).includes(__dirname));
    } else if (process.platform === 'darwin') {
      assert.equal(args.at(-1), __dirname);
      assert.equal(args[2], folder ? 'folder' : 'file');
      assert.ok(!args[1].includes(__dirname));
    } else {
      assert.equal(args.at(-1), __dirname + '/');
      assert.equal(args.includes('--directory'), folder);
    }
    done(null, result + '\r\n', '');
  });
  for (const kind of ['source', 'entry', 'key', 'archive', 'restore']) {
    folder = ['source', 'archive', 'restore'].includes(kind);
    assert.equal(await pickPath(kind, __dirname), result);
  }
  await assert.rejects(pickPath('constructor'), /Unknown path picker/);
  assert.equal(run.mock.callCount(), 5);
});

test('a cancelled picker leaves the selection empty and errors suggest manual input', async t => {
  const run = t.mock.method(childProcess, 'execFile', (file, args, options, done) => {
    done(file === 'zenity' ? { code: 1 } : null, '', '');
  });
  assert.equal(await pickPath('source'), '');
  run.mock.mockImplementation((file, args, options, done) => done({ code: 'ENOENT' }, '', ''));
  await assert.rejects(pickPath('entry'), /手動輸入/);
});

const fs = require('fs');
const getTempDir = require('../tempDir');
const path = require('path');
const { execFileSync } = require('child_process');

jest.mock('electron', () => ({
  dialog: { showSaveDialog: jest.fn() },
  ipcMain: { on: jest.fn() },
}));
jest.mock('electron-updater', () => ({ autoUpdater: { on: jest.fn() } }));

const { dialog } = require('electron');
const { Media } = require('../../src/models/Media');
const { MainModelClass } = require('../../src/models/MainModelClass');
const mediaTools = require('../../src/models/mediaTools');

const jpeg = Buffer.from(
  [
    '/9j/4AAQSkZJRgABAQAAAAAAAAD/2wBDAAMCAgICAgMCAgIDAwMDBAYEBAQEBAgG',
    'BgUGCQgKCgkICQkKDA8MCgsOCwkJDRENDg8QEBEQCgwSExIQEw8QEBD/2wBDAQMD',
    'AwQDBAgEBAgQCwkLEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQ',
    'EBAQEBAQEBAQEBAQEBD/wAARCAACAAQDAREAAhEBAxEB/8QAFAABAAAAAAAAAAAA',
    'AAAAAAAACP/EABQQAQAAAAAAAAAAAAAAAAAAAAD/xAAVAQEBAAAAAAAAAAAAAAAA',
    'AAAHCf/EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAMAwEAAhEDEQA/ADoDFU3/2Q==',
  ].join(''),
  'base64'
);
const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAQAAAACAQMAAABFZu8gAAAAIGNIUk0AAHomAACAhAAA+gAAAIDoAAB1MAAA6mAAADqYAAAXcJy6UTwAAAAGUExURQAA/////3vcmSwAAAABYktHRAH/Ai3eAAAAB3RJTUUH6gsQFRgs9uxh6wAAAAxJREFUCNdjYGBgAAAABAABJzQnCgAAAABJRU5ErkJggg==',
  'base64'
);

const tool = (...args) => {
  const invocation = mediaTools.exiftool(mediaTools.bundled ? ['-charset', 'filename=utf8', '-@', '-'] : args);
  return execFileSync(invocation.command, invocation.args, {
    input: mediaTools.bundled ? `${args.join('\n')}\n` : undefined,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
};
const exif = (file) => tool('-b', '-EXIF', file);

function jpegWithUnknownMakerNotes() {
  const tiff = Buffer.alloc(52);
  tiff.write('II');
  tiff.writeUInt16LE(42, 2);
  tiff.writeUInt32LE(8, 4);
  tiff.writeUInt16LE(1, 8);
  tiff.writeUInt16LE(0x8769, 10);
  tiff.writeUInt16LE(4, 12);
  tiff.writeUInt32LE(1, 14);
  tiff.writeUInt32LE(26, 18);
  tiff.writeUInt16LE(1, 26);
  tiff.writeUInt16LE(0x927c, 28);
  tiff.writeUInt16LE(7, 30);
  tiff.writeUInt32LE(8, 32);
  tiff.writeUInt32LE(44, 36);
  tiff.fill(0x9a, 44);
  const payload = Buffer.concat([Buffer.from('Exif\0\0'), tiff]);
  const header = Buffer.alloc(4);
  header.writeUInt16BE(0xffe1, 0);
  header.writeUInt16BE(payload.length + 2, 2);
  return Buffer.concat([jpeg.subarray(0, 2), header, payload, jpeg.subarray(2)]);
}

function addMalformedIccProfile(image) {
  const profile = Buffer.alloc(623);
  Buffer.from('0000026000000000040000006d6e74725247422058595a2007e60001000100000000000061637370', 'hex').copy(profile);
  const payload = Buffer.concat([Buffer.from('ICC_PROFILE\0'), Buffer.from([1, 1]), profile]);
  const header = Buffer.alloc(4);
  header.writeUInt16BE(0xffe2, 0);
  header.writeUInt16BE(payload.length + 2, 2);
  return Buffer.concat([image.subarray(0, 2), header, payload, image.subarray(2)]);
}

describe('cached image EXIF', () => {
  let directory;

  beforeEach(() => {
    directory = fs.mkdtempSync(path.join(getTempDir(), 'sht-vr-exif-'));
  });

  afterEach(() => {
    jest.restoreAllMocks();
    fs.rmSync(directory, { recursive: true, force: true });
  });

  test.each(['jpg', 'png'])(
    'copies the complete EXIF block into derived %s without modifying the source',
    async (ext) => {
      const source = path.join(directory, 'source.jpg');
      const target = path.join(directory, `derived.${ext}`);
      fs.writeFileSync(source, jpeg);
      fs.writeFileSync(target, ext === 'jpg' ? jpeg : png);
      tool('-overwrite_original', '-Make=Example', '-Model=Camera', '-DateTimeOriginal=2024:01:02 03:04:05', source);
      const original = fs.readFileSync(source);
      const originalExif = exif(source);
      expect(originalExif.length).toBeGreaterThan(0);

      await Media.syncCachedExif(source, target, () => true);

      expect(exif(target)).toEqual(originalExif);
      expect(fs.readFileSync(source)).toEqual(original);
    }
  );

  test('removes stale cached EXIF when the source has none and does not touch symlinks', async () => {
    const source = path.join(directory, 'source.jpg');
    const target = path.join(directory, 'derived.jpg');
    const link = path.join(directory, 'link.jpg');
    fs.writeFileSync(source, jpeg);
    fs.writeFileSync(target, jpeg);
    tool('-overwrite_original', '-Make=Old camera', target);
    fs.symlinkSync(source, link);
    await Media.syncCachedExif(source, target, () => true);
    await Media.syncCachedExif(source, link, () => true);
    expect(exif(target)).toHaveLength(0);
    expect(fs.readFileSync(source)).toEqual(jpeg);
    expect(fs.lstatSync(link).isSymbolicLink()).toBe(true);
  });

  test('preserves EXIF from a PNG source in a derived PNG', async () => {
    const source = path.join(directory, 'source.png');
    const target = path.join(directory, 'derived.png');
    fs.writeFileSync(source, png);
    fs.writeFileSync(target, png);
    tool('-overwrite_original', '-EXIF:Make=Camera', source);
    await Media.syncCachedExif(source, target, () => true);
    expect(exif(target)).toEqual(exif(source));
    expect(exif(target).length).toBeGreaterThan(0);
  });

  test('copies EXIF between paths containing non-ASCII characters', async () => {
    const source = path.join(directory, 'фото.jpg');
    const target = path.join(directory, 'копія.jpg');
    fs.writeFileSync(source, jpegWithUnknownMakerNotes());
    fs.writeFileSync(target, jpeg);
    const original = fs.readFileSync(source);
    const originalExif = exif(source);
    jest.spyOn(console, 'warn').mockImplementation(() => {});

    await Media.syncCachedExif(source, target, () => true);

    expect(exif(target)).toEqual(originalExif);
    expect(fs.readFileSync(source)).toEqual(original);
  });

  test('copies the complete EXIF block when the source has unrecognized maker notes', async () => {
    const source = path.join(directory, 'source.insp');
    const target = path.join(directory, 'derived.jpg');
    const original = jpegWithUnknownMakerNotes();
    fs.writeFileSync(source, original);
    fs.writeFileSync(target, jpeg);
    expect(tool('-s3', '-Warning', source).toString()).toContain('Unrecognized MakerNotes');
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});

    await Media.syncCachedExif(source, target, () => true);

    expect(exif(target)).toEqual(exif(source));
    expect(fs.readFileSync(source)).toEqual(original);
    expect(warn).toHaveBeenCalledWith('ExifTool: Unrecognized MakerNotes');
  });

  test('preserves the complete EXIF block when the source has a malformed ICC profile', async () => {
    const source = path.join(directory, 'source.insp');
    const target = path.join(directory, 'derived.jpg');
    fs.writeFileSync(source, jpeg);
    fs.writeFileSync(target, jpeg);
    tool('-overwrite_original', '-Make=Insta360', '-Model=Camera', source);
    const original = addMalformedIccProfile(fs.readFileSync(source));
    fs.writeFileSync(source, original);
    expect(tool('-s3', '-Warning', source).toString()).toContain('Bad length ICC_Profile (length 608)');
    const originalExif = exif(source);
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});

    await Media.syncCachedExif(source, target, () => true);

    expect(exif(target)).toEqual(originalExif);
    expect(fs.readFileSync(source)).toEqual(original);
    expect(warn).toHaveBeenCalledWith('ExifTool: Bad length ICC_Profile (length 608)');
  });

  test('does not replace a derived cache file after its library becomes stale', async () => {
    const source = path.join(directory, 'source.jpg');
    const target = path.join(directory, 'derived.jpg');
    fs.writeFileSync(source, jpeg);
    fs.writeFileSync(target, jpeg);
    tool('-overwrite_original', '-Make=Camera', source);
    let checks = 0;
    await expect(Media.syncCachedExif(source, target, () => ++checks === 1)).rejects.toThrow('changed during import');
    expect(fs.readFileSync(target)).toEqual(jpeg);
    expect(fs.readdirSync(directory).sort()).toEqual(['derived.jpg', 'source.jpg']);
  });

  test('imports an INSP derivative with EXIF and exports the exact cached bytes', async () => {
    const previousHome = process.env.SHT_VR_HOME;
    process.env.SHT_VR_HOME = directory;
    const storageRoot = path.join(directory, '.sht-vr-player');
    const staticDir = path.join(storageRoot, 'static');
    const bigDir = path.join(staticDir, 'big');
    const sourceDir = path.join(directory, 'source');
    fs.mkdirSync(bigDir, { recursive: true });
    fs.mkdirSync(sourceDir);
    const jpg = path.join(sourceDir, 'photo.jpg');
    const source = path.join(sourceDir, 'photo.insp');
    const exported = path.join(directory, 'export.jpg');
    fs.writeFileSync(jpg, jpeg);
    tool('-overwrite_original', '-Make=Insta360', '-Model=Camera', jpg);
    fs.writeFileSync(jpg, addMalformedIccProfile(fs.readFileSync(jpg)));
    fs.renameSync(jpg, source);
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const send = jest.fn();
      const model = new MainModelClass({ webContents: { send } });
      model.homedir = storageRoot;
      model.static_dir = staticDir;
      model.config.configPath = path.join(storageRoot, 'config.json');
      await model.readDir(sourceDir);
      const imported = send.mock.calls.find(([channel]) => channel === 'read-media-file')?.[1];
      expect(imported?.error).toBeUndefined();
      expect(imported).toMatchObject({ origPath: source, insp: true });
      const cached = path.join(bigDir, imported.bigName);
      expect(exif(cached)).toEqual(exif(source));
      dialog.showSaveDialog.mockResolvedValue({ canceled: false, filePath: exported });
      await expect(model.saveCurrentMedia({ origPath: source })).resolves.toEqual({ success: true });
      expect(fs.readFileSync(exported)).toEqual(fs.readFileSync(cached));
      expect(exif(exported)).toEqual(exif(source));
    } finally {
      if (previousHome === undefined) delete process.env.SHT_VR_HOME;
      else process.env.SHT_VR_HOME = previousHome;
    }
  }, 20000);
});

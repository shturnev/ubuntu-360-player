import {
  captureCanvas,
  lensDensity,
  panoramaDensity,
  SCREENSHOT_FORMATS,
  screenshotDimensions,
} from '../../src/screenshot.js';

describe('screenshot resolution', () => {
  test.each(SCREENSHOT_FORMATS)('$label has exact aspect and depends on source and FOV', (format) => {
    const density = panoramaDensity(6000, 3000);
    const base = screenshotDimensions(density, 1.2, format);
    expect(base.width * format.height).toBe(base.height * format.width);
    expect(screenshotDimensions(panoramaDensity(12000, 6000), 1.2, format).width).toBeGreaterThan(base.width);
    expect(screenshotDimensions(density, 0.6, format).width).toBeLessThan(base.width);
    const flat = screenshotDimensions(density, 1.2, format, true);
    expect(flat.width * format.height).toBe(flat.height * format.width);
  });

  test('uses the smaller of both lens densities and the corrected lens FOV', () => {
    const videos = [
      { videoWidth: 2880, videoHeight: 2880 },
      { videoWidth: 1440, videoHeight: 1440 },
    ];
    expect(lensDensity(videos, 200, 0.485)).toBeCloseTo((1440 * 0.97) / ((200 * Math.PI) / 180));
    expect(lensDensity(videos, 180, 0.485)).toBeGreaterThan(lensDensity(videos, 200, 0.485));
    expect(() => screenshotDimensions(0, 1.2, SCREENSHOT_FORMATS[0])).toThrow('too small');
  });
});

describe('screenshot canvas limits and restoration', () => {
  let canvas;
  let gl;
  let draw;

  beforeEach(() => {
    canvas = { width: 400, height: 300, toBlob: jest.fn((callback) => callback(new Blob(['jpeg']))) };
    gl = {
      MAX_VIEWPORT_DIMS: 1,
      MAX_RENDERBUFFER_SIZE: 2,
      NO_ERROR: 0,
      getParameter: jest.fn((key) => (key === 1 ? [2048, 1024] : 2048)),
      getError: jest.fn(() => 0),
      isContextLost: jest.fn(() => false),
      finish: jest.fn(),
      get drawingBufferWidth() {
        return canvas.width;
      },
      get drawingBufferHeight() {
        return canvas.height;
      },
    };
    draw = jest.fn();
  });

  test('renders at export size, then restores the previous size before encoding completes', async () => {
    let finishEncoding;
    canvas.toBlob.mockImplementation((callback) => {
      finishEncoding = callback;
    });
    const result = captureCanvas(gl, canvas, { width: 1600, height: 900 }, draw);
    expect(draw.mock.calls).toEqual([
      [1600, 900],
      [400, 300],
    ]);
    expect([canvas.width, canvas.height]).toEqual([400, 300]);
    finishEncoding(new Blob(['jpeg']));
    await expect(result).resolves.toBeInstanceOf(Blob);
  });

  test.each([
    { width: 2049, height: 900 },
    { width: 1600, height: 1025 },
  ])('rejects unsupported GPU viewport $width x $height before resizing', async (dimensions) => {
    await expect(captureCanvas(gl, canvas, dimensions, draw)).rejects.toThrow('GPU or memory limit');

    expect([canvas.width, canvas.height]).toEqual([400, 300]);
    expect(draw).not.toHaveBeenCalled();
  });

  test('rejects renderbuffer and memory limits even when the viewport is larger', async () => {
    gl.getParameter.mockImplementation((key) => (key === 1 ? [16384, 16384] : 2048));
    await expect(captureCanvas(gl, canvas, { width: 2049, height: 1000 }, draw)).rejects.toThrow('GPU or memory');
    gl.getParameter.mockImplementation((key) => (key === 1 ? [16384, 16384] : 16384));
    await expect(captureCanvas(gl, canvas, { width: 8192, height: 8192 }, draw)).rejects.toThrow('GPU or memory');
    expect(draw).not.toHaveBeenCalled();
  });

  test('restores the canvas after allocation, rendering and encoding errors', async () => {
    gl.isContextLost.mockReturnValueOnce(true);
    await expect(captureCanvas(gl, canvas, { width: 1600, height: 900 }, draw)).rejects.toThrow('allocate');
    expect([canvas.width, canvas.height]).toEqual([400, 300]);
    draw.mockImplementationOnce(() => {
      throw new Error('draw failed');
    });
    await expect(captureCanvas(gl, canvas, { width: 1600, height: 900 }, draw)).rejects.toThrow('draw failed');
    expect([canvas.width, canvas.height]).toEqual([400, 300]);
    canvas.toBlob.mockImplementation((callback) => callback(null));
    await expect(captureCanvas(gl, canvas, { width: 1600, height: 900 }, draw)).rejects.toThrow('encode');
    expect([canvas.width, canvas.height]).toEqual([400, 300]);
  });

  test('rejects JPEGs over 50 MiB without reducing quality', async () => {
    canvas.toBlob.mockImplementation((callback) => callback({ size: 50 * 1024 * 1024 + 1 }));
    await expect(captureCanvas(gl, canvas, { width: 1600, height: 900 }, draw)).rejects.toThrow('50 MiB');
    expect(canvas.toBlob).toHaveBeenCalledWith(expect.any(Function), 'image/jpeg', 0.92);
  });
});

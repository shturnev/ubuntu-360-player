export const SCREENSHOT_FORMATS = [
  { label: '16:9', width: 16, height: 9 },
  { label: '9:16', width: 9, height: 16 },
  { label: '4:3', width: 4, height: 3 },
  { label: '3:4', width: 3, height: 4 },
  { label: '1:1', width: 1, height: 1 },
];

// Use the most conservative angular pixel density of the source. Perspective
// dimensions cover the central horizontal/vertical angular spans, not a crop
// of the equirectangular image. Round down to exact integer aspect multiples.
export function screenshotDimensions(density, fov, format, flat = false) {
  const aspect = format.width / format.height;
  const vertical = flat ? Math.PI * Math.min(1, 2 / aspect) : fov;
  const horizontal = flat ? Math.PI * Math.min(2, aspect) : 2 * Math.atan(Math.tan(fov / 2) * aspect);
  const scale = Math.floor(Math.min((density * horizontal) / format.width, (density * vertical) / format.height));
  if (!Number.isFinite(scale) || scale < 1) throw new Error('The source is too small to capture this format.');
  return { width: format.width * scale, height: format.height * scale };
}

export function panoramaDensity(width, height) {
  return Math.min(width / (2 * Math.PI), height / Math.PI);
}

export function lensDensity(videos, lensDegrees, radius) {
  return Math.min(
    ...videos.map(
      (video) => (Math.min(video.videoWidth, video.videoHeight) * 2 * radius) / ((lensDegrees * Math.PI) / 180)
    )
  );
}

export async function captureCanvas(gl, canvas, dimensions, draw) {
  const { width, height } = dimensions;
  const viewport = gl.getParameter(gl.MAX_VIEWPORT_DIMS);
  const renderbuffer = gl.getParameter(gl.MAX_RENDERBUFFER_SIZE);
  if (
    !viewport ||
    width > viewport[0] ||
    height > viewport[1] ||
    width > renderbuffer ||
    height > renderbuffer ||
    width * height > 32 * 1024 * 1024
  ) {
    throw new Error('Screenshot resolution exceeds this GPU or memory limit.');
  }

  const previousWidth = canvas.width;
  const previousHeight = canvas.height;
  let encoded;
  try {
    canvas.width = width;
    canvas.height = height;
    if (gl.drawingBufferWidth !== width || gl.drawingBufferHeight !== height || gl.isContextLost()) {
      throw new Error('The GPU could not allocate the screenshot at the required resolution.');
    }
    draw(width, height);
    if (gl.getError() !== gl.NO_ERROR) throw new Error('The GPU could not render the screenshot.');
    gl.finish();
    encoded = new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.92));
  } finally {
    canvas.width = previousWidth;
    canvas.height = previousHeight;
    draw(previousWidth, previousHeight);
  }
  const blob = await encoded;
  if (!blob) throw new Error('Unable to encode the 360° view.');
  if (blob.size > 50 * 1024 * 1024) throw new Error('Screenshot exceeds the 50 MiB JPEG limit.');
  return blob;
}

export function imageData(svg) {
  return `data:image/svg+xml;base64,${Buffer.from(svg, 'utf8').toString('base64')}`;
}

export function fitDiagram(diagram, widthLimit, heightLimit, skipPixels) {
  const scale = Math.min(1, widthLimit / diagram.width, heightLimit / diagram.height);
  const width = Math.floor(diagram.width * scale);
  const height = Math.floor(diagram.height * scale) - skipPixels;
  if (width < 1 || height < 1) return undefined;

  const viewBox = `${diagram.x} ${diagram.y + skipPixels / scale} ${diagram.width} ${height / scale}`;
  const svg = diagram.svg.replace(/^<svg\b[^>]*>/, (root) => root
    .replace(/\bviewBox="[^"]*"/, `viewBox="${viewBox}"`)
    .replace(/\bwidth="[^"]*"/, `width="${width}"`)
    .replace(/\bheight="[^"]*"/, `height="${height}"`));
  return { width, height, data: imageData(svg) };
}

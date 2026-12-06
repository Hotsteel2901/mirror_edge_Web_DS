// 静态站点可直接读取这些文件，无需目录索引或构建步骤。
const files = [
  'Above the sky.wav',
  'Above_the_Glass.mp3',
  'Across the building.wav',
  'Ascending_the_Spire.mp3',
  'Jumping over building.wav',
  'Just Jumping.wav',
  'glass runner.wav',
  'super runner.wav',
];

export const ADVANCED_TRACKS = files.map((file) => ({
  name: file.replace(/\.[^.]+$/, '').replaceAll('_', ' '),
  format: file.split('.').at(-1).toUpperCase(),
  url: new URL(`../Advanced_Audio/${encodeURIComponent(file)}`, import.meta.url).href,
}));

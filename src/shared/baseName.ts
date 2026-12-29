// 路径的最后一段，同时认 `/` 和 `\`（Windows 路径）。渲染层所有「只显示文件夹名 / 文件名」的地方共用，别再自己 split('/')。
// 结尾斜杠先去掉再取；取不出来（根、空串）就原样返回。纯函数、零依赖。

export function baseName(path: string): string {
  const parts = path.replaceAll('\\', '/').replace(/\/+$/, '').split('/')
  return parts[parts.length - 1] || path
}

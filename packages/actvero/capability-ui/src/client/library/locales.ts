/** Personal library navigation and file actions. */
export const zh = {
  library: '资料库', back: '返回', opening: '正在打开资料…', close: '关闭', all: '全部', documents: '文档', sites: '站点', images: '图片', favorites: '收藏',
  recent: '最近打开', trash: '回收站', search: '搜索资料', grid: '网格视图', list: '列表视图',
  title: '名称', source: '来源', updated: '最近更新', upload: '我上传的', assistant: 'AI 助手',
  more: '更多操作', star: '添加收藏', unstar: '取消收藏', remove: '移到回收站', restore: '恢复',
  ask: '问 AI', conversation: '查看原对话', preview: '打开预览', expand: '展开侧栏', collapse: '收起侧栏',
  empty: '对话中交付的文件和你上传的资料会出现在这里', noResults: '没有匹配的资料',
  noFavorites: '还没有收藏的资料', noTrash: '回收站为空', noFiles: '这里还没有资料',
  unavailable: '暂时无法打开资料，请从原对话重试', draftFailed: '无法添加到输入框，请在对话中重试',
  storageError: '无法保存资料库设置，请检查本机存储空间', loadError: '部分资料未能加载', retry: '重试',
  ascending: '按更新时间从早到晚排序', descending: '按更新时间从晚到早排序',
  justNow: '刚刚', yesterday: '昨天', language: 'zh-CN',
}

/** English labels for the same actions. */
export const en: Record<keyof typeof zh, string> = {
  library: 'Library', back: 'Back', opening: 'Opening file…', close: 'Close', all: 'All', documents: 'Documents', sites: 'Sites', images: 'Images', favorites: 'Favorites',
  recent: 'Recently opened', trash: 'Trash', search: 'Search library', grid: 'Grid view', list: 'List view',
  title: 'Name', source: 'Source', updated: 'Last updated', upload: 'Uploaded by me', assistant: 'AI assistant',
  more: 'More actions', star: 'Add to favorites', unstar: 'Remove from favorites', remove: 'Move to trash', restore: 'Restore',
  ask: 'Ask AI', conversation: 'View conversation', preview: 'Open preview', expand: 'Show sidebar', collapse: 'Hide sidebar',
  empty: 'Files delivered in chats and your uploads will appear here', noResults: 'No matching files',
  noFavorites: 'No favorites yet', noTrash: 'Trash is empty', noFiles: 'No files here yet',
  unavailable: 'Could not open this file. Try again in the original conversation.',
  draftFailed: 'Could not add the file. Try again in the conversation.',
  storageError: 'Could not save library settings. Check local storage.', loadError: 'Some files could not be loaded', retry: 'Retry',
  ascending: 'Sort oldest first', descending: 'Sort newest first',
  justNow: 'Just now', yesterday: 'Yesterday', language: 'en-US',
}
declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap { 'actvero.library': keyof typeof zh }
}

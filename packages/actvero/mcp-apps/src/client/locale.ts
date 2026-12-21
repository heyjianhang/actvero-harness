/** Tool-result copy and consent labels. */
export const zh = {
  expand: '全屏', collapse: '退出全屏', loading: '正在加载应用…', retry: '重新加载',
  unavailable: '应用暂时无法加载，仍可展开执行过程查看工具结果。', failed: '应用请求未完成，请检查连接和权限。',
  consent: '确认应用请求', allow: '允许一次', cancel: '取消', view: '交互应用',
  'tools/call': '调用工具', 'resources/read': '读取资源', 'ui/open-link': '打开外部链接',
  'ui/download-file': '下载文件', 'ui/message': '发送消息并开始新一轮对话',
  'ui/update-model-context': '将以下内容加入对话上下文',
}
/** English fallback for every App control. */
export const en: Record<keyof typeof zh, string> = {
  expand: 'Full screen', collapse: 'Exit full screen', loading: 'Loading app…', retry: 'Reload',
  unavailable: 'The app could not load. Expand the process to view the tool result.', failed: 'App request failed. Check the connection and permissions.',
  consent: 'Confirm app request', allow: 'Allow once', cancel: 'Cancel', view: 'Interactive app',
  'tools/call': 'Call a tool', 'resources/read': 'Read a resource', 'ui/open-link': 'Open an external link',
  'ui/download-file': 'Download a file', 'ui/message': 'Send a message and start a turn',
  'ui/update-model-context': 'Add this content to the conversation context',
}

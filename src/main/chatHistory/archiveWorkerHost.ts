/// <reference types="electron-vite/node" />
// electron-vite ?nodeWorker 工厂：对话存档、历史列表、归档摘要三条线程的起线程处（launchCoverage 盯 ?nodeWorker）。
import createArchiveWorker from './archiveWorker?nodeWorker'
import createHistoryListWorker from './historyListWorker?nodeWorker'
import createArchiveDigestWorker from './archiveDigestWorker?nodeWorker'
export { createArchiveWorker, createHistoryListWorker, createArchiveDigestWorker }

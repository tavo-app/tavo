/// <reference types="electron-vite/node" />
// electron-vite ?nodeWorker 工厂：skill 使用记录扫描线程的起线程处（launchCoverage 盯 ?nodeWorker）。
import createWhoScanWorker from './whoScanWorker?nodeWorker'
export { createWhoScanWorker }

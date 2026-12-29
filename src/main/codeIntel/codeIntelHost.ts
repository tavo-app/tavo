/// <reference types="electron-vite/node" />
// electron-vite ?nodeWorker 工厂：模块级扫描线程与 TS 邻域线程的起线程处（launchCoverage 盯 ?nodeWorker）。
// 符号索引那条在 tsSymbolsHost.ts。
import createAnalyzeWorker from './codeGraphAnalyzeWorker?nodeWorker'
import createNeighborhoodWorker from './tsNeighborhoodWorker?nodeWorker'
export {createAnalyzeWorker, createNeighborhoodWorker}

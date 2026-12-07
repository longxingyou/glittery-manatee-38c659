/**
 * 「什么打败什么」的共享入口。
 *
 * 实现已按职责拆分：
 * - beats-types：类型与常量
 * - beats-words：起始词、主题词包、emoji 与归一化（零依赖，Worker 可直接引入）
 * - beats-daily：日期键、每日起始词、每周主题等纯时间逻辑
 * - beats-storage：浏览器 localStorage
 * - beats-share：分享链与 URL
 *
 * 保留这个 barrel 作为稳定入口；需要更细粒度依赖时请直接 import 对应模块。
 */

export * from './beats-types'
export * from './beats-words'
export * from './beats-daily'
export * from './beats-storage'
export * from './beats-share'

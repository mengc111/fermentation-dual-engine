'use strict';
/**
 * 局域网启动入口：让手机/平板等同一 Wi-Fi 的设备访问本机后端与模型。
 *
 * 用法：node start-lan.js   （或 npm run lan）
 * 访问：后端启动后会打印本机局域网地址，形如 http://192.168.x.x:8787/
 *
 * 说明：
 * - 只改绑定地址（0.0.0.0），其余行为与 server.js 完全一致。
 * - 平台页面由本后端直接提供（/optimized.html），因此只需一个端口。
 * - 数据接口若暴露到局域网，建议同时设置 AUTH_TOKEN（下方会提示）。
 */
process.env.HOST = process.env.HOST || '0.0.0.0';
process.env.PORT = process.env.PORT || '8787';

if (!String(process.env.AUTH_TOKEN || '').trim()) {
  console.log('[提示] 未设置 AUTH_TOKEN：局域网内任何设备都可读写本项目数据。');
  console.log('[提示] 需要保护数据时，先设置环境变量再启动，例如：');
  console.log('       set AUTH_TOKEN=你的口令 && node start-lan.js   （Windows CMD）');
}

const os = require('os');
const nets = os.networkInterfaces();
const addrs = [];
Object.keys(nets).forEach((name) => {
  (nets[name] || []).forEach((n) => {
    if (n && n.family === 'IPv4' && !n.internal) addrs.push({ name, address: n.address });
  });
});
if (addrs.length) {
  console.log('可用的局域网访问地址：');
  addrs.forEach((a) => console.log('  http://' + a.address + ':' + process.env.PORT + '/   （' + a.name + '）'));
} else {
  console.log('[提示] 未检测到局域网 IPv4 地址：请确认已连接 Wi-Fi 或网线。');
}
console.log('[提示] 首次启动若弹出 Windows 防火墙提示，请勾选“专用网络”并允许访问。');

require('./server.js');

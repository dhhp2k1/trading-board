'use strict';

const portfolioApi = {
  async call(path = '', payload) {
    const options = { cache: 'no-store' };
    // Do not leave a hung read blocking all subsequent quote ticks. Never abort writes.
    if ((path === '/snapshot' || path.startsWith('/series') || path.startsWith('/review') || path.startsWith('/exposure')) && payload === undefined && typeof globalThis.AbortSignal?.timeout === 'function') {
      options.signal = AbortSignal.timeout(12000);
    }
    if (payload !== undefined) {
      options.method = 'POST';
      options.headers = { 'Content-Type': 'application/json' };
      options.body = JSON.stringify(payload);
    }
    let response;
    try {
      response = await fetch('/api/portfolio' + path, options);
    } catch (error) {
      throw new Error('网络请求失败 · ' + (error?.message || String(error)));
    }
    const body = await response.text();
    let result;
    try {
      result = body ? JSON.parse(body) : {};
    } catch {
      result = undefined;
    }
    if (!response.ok) {
      const detail = result?.error ?? result?.message ?? body.trim();
      const error = new Error(detail || '请求失败（' + response.status + '）');
      error.status = response.status;
      throw error;
    }
    if (result === undefined) {
      throw new Error('接口返回了无效的 JSON · ' + (body.trim() || '空响应'));
    }
    return result;
  }
};

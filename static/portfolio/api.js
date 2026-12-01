'use strict';

const portfolioApi = {
  async call(path = '', payload) {
    const options = { cache: 'no-store' };
    if (payload !== undefined) {
      options.method = 'POST';
      options.headers = { 'Content-Type': 'application/json' };
      options.body = JSON.stringify(payload);
    }
    const response = await fetch('/api/portfolio' + path, options);
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || '请求失败（' + response.status + '）');
    return result;
  }
};

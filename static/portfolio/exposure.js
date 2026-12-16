/* Pure calculations. Values stay in the local page and never enter provider requests. */
const portfolioExposure = (() => {
  const names = Object.fromEntries(('NVDA:英伟达 AAPL:苹果 MSFT:微软 AMZN:亚马逊 GOOG:谷歌母公司Alphabet META:Meta平台 TSLA:特斯拉 ' +
    'AVGO:博通 AMD:超威半导体 MU:美光科技 INTC:英特尔 NFLX:奈飞 QCOM:高通 AMAT:应用材料 CSCO:思科 PLTR:帕兰提尔 ' +
    'WMT:沃尔玛 COST:好市多 PEP:百事可乐 SBUX:星巴克 ADBE:奥多比 LRCX:泛林集团 TXN:德州仪器 KLAC:科磊 ' +
    'AMGN:安进 GILD:吉利德 JPM:摩根大通 BRK.B:伯克希尔哈撒韦 V:维萨 MA:万事达 LLY:礼来 JNJ:强生 XOM:埃克森美孚 ' +
    'ORCL:甲骨文 IBM:国际商业机器 CRM:赛富时 KO:可口可乐 PG:宝洁 BAC:美国银行 ASML:阿斯麦 TSM:台积电 ' +
    'BABA:阿里巴巴 TCEHY:腾讯控股 JD:京东 BIDU:百度 PDD:拼多多 NIO:蔚来 LI:理想汽车 XPEV:小鹏汽车 ' +
    'BILI:哔哩哔哩 NTES:网易 TCOM:携程集团 SHOP:Shopify ARM:安谋 HSBC:汇丰控股').split(' ').map(s => s.split(':')));
  // Local display labels, including translated short names where the quote provider returns only English.
  const labels = Object.fromEntries(('SPCX:太空探索技术 CRWD:众击网络安全 SHOP:Shopify电商 TMUS:美国移动通信 APP:艾普洛文 BKNG:缤客控股 '+
    'DASH:DoorDash外卖 DDOG:Datadog云监控 LITE:朗美通 HONA:霍尼韦尔航空航天 FANG:响尾蛇能源 PYPL:贝宝 FER:法罗里奥 '+
    'ODFL:老道明货运 RKLB:火箭实验室 ALAB:艾斯特拉实验室 WDAY:Workday企业软件 AXON:Axon企业 MSTR:微策略 CRWV:CoreWeave云计算 '+
    'ANET:阿里斯塔网络 GEV:通用电气维诺瓦 WELL:维尔塔医疗地产 HWM:豪美特航空航天 MMM:明尼苏达矿业制造 PSX:菲利普斯66 '+
    'ELV:Elevance健康 TDG:TransDigm航空部件 COR:Cencora医药 TRGP:塔尔加资源 KKR:KKR集团 CVNA:Carvana汽车 O:房地产收入 '+
    'HOOD:罗宾汉证券 BE:布鲁姆能源 TFC:Truist金融 COHR:相干公司 VMRK:Vivmark住宅 FERG:弗格森企业 YUM:百胜餐饮 '+
    'VYLR:Vylor公司 EBAY:亿贝 XYZ:Block支付 VEEV:维瓦系统 P:Everpure存储 EXR:额外空间仓储 OKTA:Okta身份管理 '+
    'LYV:现场娱乐 TDY:特利丹科技 ADM:阿彻丹尼尔斯米德兰 CPAY:Corpay支付 VLTO:维尔拓 EME:埃姆科集团 CASY:凯西便利店 '+
    'ARES:阿瑞斯管理 STLD:钢铁动力 VICI:维西地产 TWLO:Twilio通信 WST:西氏医药服务 TPR:泰佩思琦 FFIV:F5网络 '+
    'Q:Qnity电子 WSM:威廉姆斯索诺玛 PTC:PTC工业软件 NRG:NRG能源 COIN:Coinbase交易平台 CDW:CDW技术服务 SW:斯默菲特西岩 '+
    'SYF:同步金融 AMCR:安姆科 FTV:福迪威 EVRG:Evergy电力 EXE:Expand能源 LDOS:雷多斯 GEN:Gen数字安全 IEX:伊迪士 '+
    'RVTY:瑞孚迪 GPC:原厂配件 ALLE:安朗杰 TPL:德州太平洋土地 RKT:火箭公司 INVH:Invitation住宅 FDXF:联邦快递货运 '+
    'DOC:Healthpeak医疗地产 EG:珠峰集团 FICO:费埃哲 NVR:NVR住宅 GDDY:GoDaddy域名 TKO:TKO集团 SOLV:索尔文图姆 '+
    'REG:丽晶中心 ROL:罗林斯 GL:环球人寿 DECK:德克斯户外 APTV:安波福 BF.B:百富门 SKYD:天空之舞传媒').split(' ').map(x=>x.split(':')));
  const aliases = { GOOGL:'GOOG', FOXA:'FOX', NWSA:'NWS', 'BRK.A':'BRK.B', '09988':'BABA', '00700':'TCEHY', '09618':'JD',
    '09888':'BIDU', '09866':'NIO', '02015':'LI', '09868':'XPEV', '09626':'BILI', '09999':'NTES',
    '09961':'TCOM', '00005':'HSBC', '02330.TW':'TSM', '2330.TW':'TSM' };
  const tech = new Set('NVDA AAPL MSFT AVGO AMD MU INTC QCOM AMAT CSCO PLTR ADBE LRCX TXN KLAC ORCL IBM CRM'.split(' '));
  const china = new Set('BABA TCEHY JD BIDU PDD NIO LI XPEV BILI NTES TCOM'.split(' '));
  const extra = { ASML:['荷兰','信息技术'], TSM:['中国台湾','信息技术'], SHOP:['加拿大','信息技术'],
    ARM:['英国','信息技术'], HSBC:['英国','金融'], GOOG:['美国','通信服务'], META:['美国','通信服务'],
    AMZN:['美国','可选消费'], TSLA:['美国','可选消费'], SPCX:['美国','工业'], MELI:['乌拉圭','可选消费'],
    CCEP:['英国','必选消费'], FER:['荷兰','工业'], TRI:['加拿大','工业'], RKLB:['美国','工业'],
    ALAB:['美国','信息技术'], ALNY:['美国','医疗保健'], MSTR:['美国','信息技术'], NBIS:['荷兰','信息技术'],
    CRWV:['美国','信息技术'], PDD:['中国内地','可选消费'], BABA:['中国内地','可选消费'],
    TCEHY:['中国内地','通信服务'], JD:['中国内地','可选消费'], BIDU:['中国内地','通信服务'] };
  const india=new Set('ICICIBC HDFCB RELIANCE MM SBIN BHARTI AXSB TTAN APHS ETERNAL'.split(' '));
  const listings = {
    ROPSW:['ROCHE','罗氏','瑞士','CHF'], 'ROP.CHF':['ROCHE','罗氏','瑞士','CHF'],
    'RO.CHF':['ROCHE','罗氏','瑞士','CHF'], 'NOVN.CHF':['NOVN','诺华','瑞士','CHF'],
    NOVN:['NOVN','诺华','瑞士','CHF'], 'AZN.GBP':['AZN','阿斯利康','英国','GBP']
  };
  function security(row, metadata, fundCode) {
    const code = String(row.code).toUpperCase().replace(/^(?:HK|SH|SZ|BJ)(?=\d)/,'').replace(/\.HK$/,'')
      .replace(/\.US$/,'').replace(/^BRK[ /-]/,'BRK.');
    const raw = /^\d{1,4}$/.test(code) ? code.padStart(5,'0') : code;
    if ((raw==='000660' && /海力士|HYNIX/i.test(row.name)) ||
        (raw==='005930' && /三星电子|SAMSUNG ELECTRONICS/i.test(row.name))) {
      return {company:raw+'.KR',name:raw==='000660'?'SK海力士':'三星电子',
        country:'韩国',industry:'信息技术',currency:'KRW'};
    }
    if (fundCode==='006105' && india.has(raw))
      return {company:raw+'.IN',name:row.name,country:'印度',industry:row.industry,currency:'INR'};
    const listing=raw==='AZN' && /\(UK\)|英国/i.test(row.name) ? listings['AZN.GBP'] : listings[raw];
    if (listing) {
      const [company,name,country,currency]=listing;
      return {company,name,country,currency,industry:'医疗保健'};
    }
    if (raw==='02899' && /紫金矿业|ZIJIN/i.test(row.name))
      return {company:'601899',name:'紫金矿业',country:'中国内地',industry:row.industry,currency:'HKD'};
    if (raw==='ASX' && /日月光|ASE TECHNOLOGY/i.test(row.name))
      return {company:'ASX',name:'日月光半导体',country:'中国台湾',industry:'信息技术',currency:'USD'};
    const key = Object.hasOwn(aliases,raw) ? aliases[raw] : raw;
    const local = /^\d{6}$/.test(raw), hk = /^\d{5}$/.test(raw);
    const meta = metadata[key] || metadata[raw] || {};
    const [region, sector] = extra[key] || [];
    return { company:key, name:labels[key] || names[key] || meta.name || row.name || key,
      country:row.country || meta.country || region || (local || china.has(key) ? '中国内地' : tech.has(key) ? '美国' : null),
      industry:row.industry || meta.industry || sector || (tech.has(key) ? '信息技术' :
        ['159502','000369'].includes(fundCode) ? '医疗保健' : null),
      currency:row.currency || (local ? 'CNY' : hk ? 'HKD' : raw.endsWith('.TW') ? 'TWD' :
        metadata[raw] || names[raw] || raw==='GOOGL' ? 'USD' : null) };
  }

  // Calendar-day tolerances include publication lag. Never extend an estimate by cache age.
  const limits={monthly:45,daily:7,quarterly:135};
  const policy='按自然日计，含发布缓冲。月度指数 '+limits.monthly+' 天，发行商日持仓 '+limits.daily+
    ' 天，境内 ETF 季报 '+limits.quarterly+' 天。超限不用于估算。';
  const child=row=>row?.fund || ['SPY','QQQ','QQQM','IVV','VOO'].includes(row?.code);
  const unresolved=row=>/(?:^|[^a-z])ETF(?![a-z])|交易型开放式|交易所交易基金/i.test(row.name||'');
  function dateError(day,today) {
    if (!day) return '缺日期';
    if (!/^\d{4}-\d\d-\d\d$/.test(day) || !Number.isFinite(Date.parse(day)) ||
        new Date(day).toISOString().slice(0,10)!==day) return '日期异常';
    return day>today?'未来日期':'';
  }
  function validRows(rows) {
    return Array.isArray(rows) && rows.length && rows.every(x=>x?.code && Number.isFinite(x.pct) && x.pct>0)
      && rows.reduce((n,x)=>n+x.pct,0)<=100.01;
  }
  // Compare at one leaf, before grouping. Ancestor weights apply equally to both choices.
  function coverage(rows,scale) {
    if (!validRows(rows)) return 0;
    const sum=rows.reduce((n,x)=>n+x.pct,0);
    return scale*rows.reduce((n,x)=>n+(child(x)||unresolved(x)?0:x.pct),0)/Math.max(100,sum);
  }
  function selectSource(spec,ticker,original,reports,scale,today,root) {
    const choices=[];
    if (spec.index) choices.push(['index:'+spec.index,'指数权重',limits.monthly]);
    if (spec.etf && spec.etf!==ticker)
      choices.push([spec.etf,'同指数ETF代理',/^\d{6}$/.test(spec.etf)?limits.quarterly:limits.daily]);
    if (!choices.length) {
      root.issues.add(spec.name+' 缺指数权重，按披露');
      return null;
    }
    const baseline=dateError(original?.date,today)?0:coverage(original.stocks,1);
    const pct=n=>(100*n).toFixed(2)+'%';
    for (const [source,kind,limit] of choices) {
      const r=reports[source];
      const label=ticker+' '+spec.name+' '+kind+' '+source.replace('index:','');
      if (!r) { root.issues.add(label+' 缺数据'); continue; }
      const rows=r.stocks;
      const stamp=label+' '+(r.source||'')+' '+(r.date||'—')+'（限 '+limit+' 天）';
      root.dates.add(stamp);
      const age=(Date.parse(today)-Date.parse(r.date))/86400000;
      const error=r.dateIssue || dateError(r.date,today) || (age>limit?'已过期':'');
      if (!validRows(rows) || rows.some(child) || new Set(rows.map(x=>x.code)).size!==rows.length) {
        root.issues.add(label+' '+(error||'权重异常'));
        if (baseline) break;
        continue;
      }
      const candidate=coverage(rows,scale);
      if (error || !candidate || candidate+1e-12<baseline) {
        root.issues.add(label+' '+[error,!candidate?'无有效公司':candidate+1e-12<baseline?'覆盖较低':'']
          .filter(Boolean).join('、')+'（估算 '+pct(candidate)+'，披露 '+pct(baseline)+'），未采用');
        if (baseline) break;
        continue;
      }
      if (source===spec.etf) root.issues.add('缺可用指数权重，使用同指数ETF披露');
      return {source,report:r,note:label+' 估算 × '+pct(scale)};
    }
    root.issues.add(spec.name+(baseline?' 回退披露':' 无可用估算'));
    return null;
  }

  // One parent, one report date. Replaces rather than adds to that parent's online disclosure.
  function parseLinks(text, today) {
    const links = Object.create(null);
    for (const [i,line] of text.split(/\r?\n/).entries()) {
      if (!line.trim()) continue;
      const [parent,child,weight,day,...rest] = line.trim().toUpperCase().split(/[,\s，]+/);
      const pct = Number(weight?.replace(/[%％]$/,''));
      const valid = s => /^(?:\d{6}|[A-Z]{2,6})$/.test(s);
      if (!valid(parent) || !valid(child) || parent===child || !(pct>0 && pct<=100) || rest.length ||
          !/^\d{4}-\d\d-\d\d$/.test(day) || !Number.isFinite(Date.parse(day)) ||
          new Date(day).toISOString().slice(0,10)!==day || day>today)
        throw Error('第 '+(i+1)+' 行请核对代码、百分比与报告日期');
      const r = links[parent] ??= {date:day,stocks:[],source:'手录报告'};
      if (r.date!==day || r.stocks.some(x=>x.code===child) || r.stocks.reduce((n,x)=>n+x.pct,pct)>100.000001)
        throw Error('第 '+(i+1)+' 行有重复、报告期不一致或合计超过 100%');
      r.stocks.push({code:child,pct,fund:true});
    }
    return links;
  }

  function calculate(positions, data, options={}) {
    const {funds,reports,metadata={},tracking={},direct={}} = data;
    const {links={},proxy=true,group='company'} = options;
    const today=data.asOf || new Date(Date.now()+8*3600000).toISOString().slice(0,10);
    const groups = new Map(), roots=[], vectors=new Map(), companies=new Map();
    let base=0, actual=0, estimate=0, missing=0;
    const highlights={NVDA:0,'美国':0,'信息技术':0},productValues={gold:0,bond:0};
    for (const h of positions) {
      if (!(h.shares>0)) continue;
      const code = funds[h.id] || String(h.code).replace(/^(sh|sz|bj)/,'');
      const value = h.value;
      const root = {h,code,value,known:0,estimate:0,issues:new Set(),dates:new Set()};
      roots.push(root);
      if (!Number.isFinite(value) || value<=0) { missing++; root.issues.add('缺确认价格'); continue; }
      base += value;
      if (data.products?.[code]) {
        const type=data.products[code];
        productValues[type]+=value;
        root.issues.add(type==='gold'?'黄金产品，单列':'债券产品，单列');
        continue;
      }
      const weights=new Map();
      function add(row, amount, path, estimated, fundCode) {
        const s=security(row,metadata,fundCode);
        if (!s.company || !(amount>0)) return;
        weights.set(s.company,(weights.get(s.company)||0)+amount/value);
        companies.set(s.company,(companies.get(s.company)||0)+amount);
        for (const k of [s.company,s.country,s.industry]) if (Object.hasOwn(highlights,k)) highlights[k]+=amount;
        const key=s[group];
        if (!key) { root.issues.add('缺分类'); return; }
        const item=groups.get(key) || {key,name:group==='company'?s.name:key,amount:0,estimate:0,parts:[]};
        item.amount+=amount; root.known+=amount;
        if (estimated) { item.estimate+=amount; estimate+=amount; root.estimate+=amount; }
        else actual+=amount;
        item.parts.push({h,amount,path,s,estimated,code:row.code});
        groups.set(key,item);
      }
      let visits=0;
      function walk(ticker, amount, path, visited, estimated) {
        if (visited.includes(ticker) || visited.length>=8 || ++visits>2000) { root.issues.add('循环或层数超限'); return; }
        let r=links[ticker] || reports[ticker];
        const spec=tracking[ticker];
        const parent=links[ticker] || r?.stocks?.some(child);
        const feeder=spec?.feeder || !visited.length && /联接|连接/.test(h.name||'');
        if (proxy && !visited.length && !spec && (h.qdii || /指数|ETF|联接|纳指|标普/i.test(h.name||'')))
          root.issues.add(ticker+' 未确认跟踪指数，按披露');
        if (proxy && !parent && spec) {
          if (feeder) root.issues.add('缺联接比例，按披露');
          else {
            const scale=!visited.length && Number.isFinite(h.exposure) && h.exposure>=0 && h.exposure<=1 ? h.exposure : 1;
            const choice=selectSource(spec,ticker,r,reports,scale,today,root);
            if (choice) {
              amount*=scale;
              path=[...path,choice.note];
              estimated=true;
              r=choice.report;
              if (scale<1) root.issues.add('未跟踪部分');
              ticker=choice.source;
            }
          }
        } else if (proxy && !spec && !parent && visited.length) {
          root.issues.add(ticker+' 未确认跟踪指数，按披露');
        }
        const invalid=r && (r.dateIssue || dateError(r.date,today));
        if (invalid) { root.issues.add(ticker+' '+(r.date||'')+' '+invalid); return; }
        if (!r?.stocks?.length) { root.issues.add(ticker+' 缺披露'); return; }
        if (!validRows(r.stocks)) { root.issues.add('权重异常'); return; }
        const sum=r.stocks.reduce((n,x)=>n+x.pct,0);
        if (!estimated) root.dates.add(ticker+' '+r.date+' '+(r.source||'披露'));
        if (sum<99.999999) root.issues.add(estimated?'估算未覆盖':'未披露或非股票');
        for (const row of r.stocks) {
          const part=amount*row.pct/Math.max(100,sum);
          const next=[...path,ticker.replace('index:','')+' '+r.date+' '+(r.source||'披露')+' × '+row.pct+'%'];
          if (child(row)) {
            walk(row.code,part,next,[...visited,ticker],estimated);
          }
          else if (unresolved(row)) root.issues.add('待匹配子基金');
          else add(row,part,next,estimated,ticker);
        }
      }
      if (Object.hasOwn(direct,h.id)) {
        add({code,name:h.name,industry:direct[h.id]},value,['直接持有'],false);
      } else {
        walk(code,value,[],[],false);
        if (weights.size) {
          const portfolio=data.portfolios?.[code]||code;
          const vector=vectors.get(portfolio) || {code:portfolio,name:h.name,total:0,weights:new Map()};
          vector.total+=value;
          for (const [key,w] of weights) vector.weights.set(key,(vector.weights.get(key)||0)+w*value);
          vectors.set(portfolio,vector);
        }
      }
    }
    const overlap=[];
    const list=[...vectors.values()];
    for (const [i,a] of list.entries()) for (const b of list.slice(i+1)) {
      let ratio=0,count=0;
      for (const [k,w] of a.weights) if (b.weights.has(k)) {
        ratio+=Math.min(w/a.total,b.weights.get(k)/b.total); count++;
      }
      overlap.push({a,b,ratio,count});
    }
    const top=[...companies.values()].sort((a,b)=>b-a).slice(0,10).reduce((a,b)=>a+b,0);
    const unknown=Math.max(0,base-actual-estimate-productValues.gold-productValues.bond);
    return {base,actual,estimate,missing,highlights,unknown,productValues,roots,top,
      overlap:overlap.sort((a,b)=>b.ratio-a.ratio),groups:[...groups.values()].sort((a,b)=>b.amount-a.amount)};
  }
  return {calculate,parseLinks,security,policy};
})();
if(typeof module!=='undefined') module.exports=portfolioExposure;

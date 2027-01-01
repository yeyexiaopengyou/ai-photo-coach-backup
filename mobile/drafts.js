// 只在本机保存。列表读取缩略图，调色和下载才取大图。
const draftsDB = (() => {
  let connected;
  function open() {
    if (!connected) connected = new Promise((resolve, reject) => {
      const req = indexedDB.open('apc-album', 1);
      req.onupgradeneeded = () => {
        req.result.createObjectStore('index', { keyPath:'id' });
        req.result.createObjectStore('photos');
      };
      req.onerror = () => reject(req.error);
      req.onsuccess = () => resolve(req.result);
    });
    return connected;
  }
  async function transaction(mode, work) {
    const db = await open();
    return new Promise((resolve,reject) => {
      const tx = db.transaction(['index','photos'], mode);
      let result;
      tx.oncomplete = () => resolve(result?.result);
      tx.onabort = () => reject(tx.error || new Error('草稿事务中断'));
      try { result = work(tx.objectStore('index'), tx.objectStore('photos')); }
      catch (err) { tx.abort(); reject(err); }
    });
  }
  function saveMany(records) {
    return transaction('readwrite', (index, photos) => {
      for (const {photo, ...info} of records) {
        index.put(info);
        photos.put(photo || info.thumb, info.id);
      }
    });
  }
  function legacy() {
    try { return JSON.parse(localStorage.getItem('apc_drafts') || '[]'); } catch { return []; }
  }
  let migration;
  function migrate() {
    if (!migration) migration = (async () => {
      const old = legacy();
      if (!old.length) return;
      await saveMany(old);
      localStorage.removeItem('apc_drafts');
    })();
    return migration;
  }
  async function list() {
    try {
      await migrate();
      const items = await transaction('readonly', index => index.getAll());
      return items.sort((a,b) => b.ts-a.ts);
    } catch (err) {
      const old = legacy();
      if (old.length) return old;
      throw err;
    }
  }
  async function get(id) {
    try {
      await migrate();
      return await transaction('readonly', (_,photos) => photos.get(id));
    } catch (err) {
      const item = legacy().find(d => d.id === id);
      if (item) return item.photo || item.thumb;
      throw err;
    }
  }
  async function remove(items) {
    await migrate();
    const removed = [];
    await transaction('readwrite', (index,photos) => {
      for (const item of items) {
        const request = photos.get(item.id);
        request.onsuccess = () => { if (request.result) removed.push({...item,photo:request.result}); };
        photos.delete(item.id);
        index.delete(item.id);
      }
    });
    return removed;
  }
  return {list, get, remove, async save(items) { await migrate(); await saveMany(items); }};
})();
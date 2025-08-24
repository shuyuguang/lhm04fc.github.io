// db.js

// 1. 创建数据库实例
// 我们给数据库起个名字叫 'FelotusDB'，版本号是 1
const db = new Dexie('FelotusDB');

// 2. 定义数据库的结构 (Schema)
// 我们只创建一个“表”，叫做 'keyValueStore'
// 'key' 是主键 (用来查找的唯一标识，就像 localStorage 的 key)
// 'value' 是我们要存储的数据
db.version(1).stores({
    keyValueStore: '&key, value'
});

// 3. 封装成我们熟悉的 getItem 和 setItem
const localDB = {
    /**
     * 像 localStorage.setItem 一样存储数据
     * @param {string} key - 存储的键
     * @param {any} value - 存储的值 (可以是对象、数组等，无需手动转JSON)
     * @returns {Promise<string>}
     */
    async setItem(key, value) {
        // db.keyValueStore.put() 会智能地处理新增和更新
        // 如果 key 已存在，就更新 value；如果不存在，就新增。
        try {
            await db.keyValueStore.put({ key, value });
            console.log(`[DB] Data saved for key: ${key}`);
        } catch (error) {
            console.error(`[DB] Failed to save data for key: ${key}`, error);
        }
    },

    /**
     * 像 localStorage.getItem 一样读取数据
     * @param {string} key - 要读取的键
     * @returns {Promise<any|null>} - 返回存储的值，如果找不到则返回 null
     */
    async getItem(key) {
        try {
            const result = await db.keyValueStore.get(key);
            if (result) {
                console.log(`[DB] Data retrieved for key: ${key}`);
                return result.value; // 我们只关心 value 部分
            } else {
                console.log(`[DB] No data found for key: ${key}`);
                return null; // 保持和 localStorage.getItem 找不到时返回 null 的行为一致
            }
        } catch (error) {
            console.error(`[DB] Failed to retrieve data for key: ${key}`, error);
            return null;
        }
    },

    /**
     * 像 localStorage.removeItem 一样删除数据
     * @param {string} key - 要删除的键
     * @returns {Promise<void>}
     */
    async removeItem(key) {
        try {
            await db.keyValueStore.delete(key);
            console.log(`[DB] Data removed for key: ${key}`);
        } catch (error) {
            console.error(`[DB] Failed to remove data for key: ${key}`, error);
        }
    }
};

// 你可以打开浏览器的开发者工具(F12)，在 Console 面板看到 [DB] 开头的日志，方便调试。
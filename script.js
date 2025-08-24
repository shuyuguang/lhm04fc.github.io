// script.js 

class ChatManager {
    constructor() {
        this.currentCharacterId = null;
        this.currentCharacter = null;
        this.currentUserProfile = null;
        this.chatHistory = [];
        this.allChats = {};
        this.isAITyping = false;
        this.waitingMessages = []; // 用于暂存消息的数组

        // 这些元素在 DOMContentLoaded 后才会被赋值
        this.chatArea = null;
        this.chatInput = null;
        this.sendButton = null;
        this.headerName = null;
        this.chatPage = null;
        this.chatInputBar = null;
        this.batchSendActions = null;
        this.btnWaitSend = null;
        this.btnConfirmSend = null;
        
        this.smileIcon = null;
        this.emojiPanel = null;
    }

    init() {
        this.chatArea = document.querySelector('#page-chat-interface .chat-area');
        this.chatInput = document.getElementById('chat-textarea');
        this.sendButton = document.getElementById('chat-send-btn');
        this.headerName = document.getElementById('chat-interface-char-name');
        this.chatPage = document.getElementById('page-chat-interface');
        this.chatInputBar = document.querySelector('#page-chat-interface .chat-input-bar');
        this.batchSendActions = document.getElementById('batch-send-actions');
        this.btnWaitSend = document.getElementById('btn-wait-send');
        this.btnConfirmSend = document.getElementById('btn-confirm-send');
        this.smileIcon = document.getElementById('chat-smile-icon');
        this.emojiPanel = document.getElementById('emoji-panel');

        // 注意：loadChatHistory 现在是异步的，在 DOMContentLoaded 中单独调用
        this.setupChatInterface();
        this.bindEvents();
    }

    // ===== [DB] 数据管理 (已升级到 Dexie.js) =====
    async loadChatHistory() {
        const saved = await localDB.getItem('felotus_chat_history');
        if (saved) {
            this.allChats = saved; // Dexie 自动处理 JSON，直接赋值
        } else {
            this.allChats = {};
        }
    }

    async saveChatHistory() {
        await localDB.setItem('felotus_chat_history', this.allChats);
    }

    // ===== 聊天界面管理 =====
    async openChat(characterId, characterData, userProfile) { // [DB] 添加 async
        this.currentCharacterId = characterId;
        this.currentCharacter = characterData;
        this.currentUserProfile = userProfile;
        
        this.waitingMessages = []; 
        this.toggleBatchActions(false);
        if(this.chatInput) this.chatInput.value = '';

        this.chatHistory = this.allChats[characterId] || [];

        this.waitingMessages = this.chatHistory.filter(msg => msg.status === 'waiting');
        if (this.waitingMessages.length > 0) {
            this.toggleBatchActions(true);
        }
        
        if (this.chatHistory.length === 0) {
            await this.addWelcomeMessage(); // [DB] 添加 await
        }
        
        this.renderChatHistory();
        this.updateChatHeader();
        if(this.chatPage) this.chatPage.classList.add('active');
    }

    closeEmojiPanel() {
        if (this.emojiPanel && this.emojiPanel.classList.contains('visible')) {
            this.emojiPanel.classList.remove('visible');
            this.smileIcon.classList.remove('active');
        }
    }

    async addWelcomeMessage() { // [DB] 添加 async
        const welcomeMessage = {
            id: Date.now(),
            type: 'received',
            content: '你好呀！我们已经是好友了，现在开始聊天吧！',
            timestamp: new Date().toISOString(),
            avatar: this.currentCharacter.avatar
        };
        this.chatHistory.push(welcomeMessage);
        await this.saveCurrentChat(); // [DB] 添加 await
    }

    toggleBatchActions(show) {
        if (!this.batchSendActions) return;
        if (show) {
            this.batchSendActions.classList.add('visible');
        } else {
            this.batchSendActions.classList.remove('visible');
        }
    }

    async waitAndSend() { // [DB] 添加 async
        if (!this.chatInput) return;
        const content = this.chatInput.value.trim();
        if (!content) return;

        const userMessage = {
            id: Date.now(),
            type: 'sent',
            content: content,
            timestamp: new Date().toISOString(),
            avatar: this.currentUserProfile.avatar || 'https://i.imgur.com/uG2g8xX.png',
            status: 'waiting'
        };

        this.chatHistory.push(userMessage);
        this.waitingMessages.push(userMessage);

        await this.saveCurrentChat(); // [DB] 添加 await
        this.appendMessageToUI(userMessage);
        this.chatInput.value = '';
        
        const event = new Event('input', { bubbles: true });
        this.chatInput.dispatchEvent(event);
        this.chatInput.focus();
    }

    async confirmAndSendBatch() {
        if (this.chatInput && this.chatInput.value.trim()) {
            await this.waitAndSend(); // [DB] 添加 await
        }

        if (this.waitingMessages.length === 0) return;

        this.toggleBatchActions(false);

        // [BUGFIX] 状态保存时机修复
        // 1. 在调用AI前，立刻将所有等待消息的状态改为“正在发送”
        this.waitingMessages.forEach(msg => {
            msg.status = 'sending'; 
        });
        
        // 2. 立刻保存一次这个“正在发送”的状态
        await this.saveCurrentChat();

        const combinedContent = this.waitingMessages.map(msg => msg.content).join('\n\n');
        const messageContext = {
            character: this.currentCharacter,
            userProfile: this.currentUserProfile,
            chatHistory: this.chatHistory.slice(0, -this.waitingMessages.length)
        };

        this.showTypingIndicator();
        this.isAITyping = true;

        try {
            const aiResponseText = await this.callAI(combinedContent, messageContext);
            
            this.waitingMessages.forEach(msg => delete msg.status);
    this.hideTypingIndicator();

    // ================== 【“命令解释器”逻辑开始】 ==================
    let actions = [];

    // 步骤1: 尝试解析AI返回的JSON
    try {
        // 有些AI模型喜欢在JSON前后加上 ```json ... ```, 我们先把它去掉
        const cleanedJsonText = aiResponseText.replace(/^```json\s*|```$/g, '').trim();
        const responseObject = JSON.parse(cleanedJsonText);
        
        // 检查格式是否正确
        if (responseObject && Array.isArray(responseObject.actions)) {
            actions = responseObject.actions;
        } else {
            // 格式不正确，当作普通文本处理
            throw new Error("AI返回的JSON格式不规范");
        }
    } catch (e) {
        // 步骤2: 如果解析失败 (说明AI没听话，返回了普通文本)，我们就做一个降级处理
        console.warn("AI未返回有效的JSON，已降级为纯文本处理:", aiResponseText);
        // 把整个回复当作一个单一的文本动作
        actions.push({ type: 'text', content: aiResponseText });
    }

    // 步骤3: 遍历actions数组，逐个执行动作 (显示消息)
    for (const [index, action] of actions.entries()) {
        if (action.type === 'text' && action.content) {
            // 这是个文本动作
            const aiTextMessage = {
                id: Date.now() + index + 1,
                type: 'received',
                content: action.content.trim(),
                timestamp: new Date().toISOString(),
                avatar: messageContext.character.avatar
            };
            this.chatHistory.push(aiTextMessage);
            this.appendMessageToUI(aiTextMessage);

        } else if (action.type === 'emoji' && action.content) {
            // 这是个表情动作
            const foundEmoji = this.searchEmoji(action.content);
            if (foundEmoji) {
                const aiEmojiMessage = {
                    id: Date.now() + index + 1,
                    type: 'received',
                    isEmoji: true,
                    content: foundEmoji.data,
                    name: foundEmoji.name,
                    timestamp: new Date().toISOString(),
                    avatar: messageContext.character.avatar
                };
                this.chatHistory.push(aiEmojiMessage);
                this.appendMessageToUI(aiEmojiMessage);
            } else {
                 console.warn(`AI试图发送一个不存在的表情: ${action.content}`);
            }
        }
        
        // 每条消息之间增加一点点延迟，看起来更自然
        await new Promise(resolve => setTimeout(resolve, Math.random() * 400 + 200));
    }
    // ================== 【“命令解释器”逻辑结束】 ==================

    // 所有消息都处理并推入 chatHistory 后，最后统一保存一次
    await this.saveCurrentChat();

} catch (error) {
            console.error('AI调用失败:', error);
            const errorMessage = {
                id: Date.now() + 1,
                type: 'received',
                content: `抱歉，我现在无法回复。\n错误: ${error.message}`,
                timestamp: new Date().toISOString(),
                avatar: messageContext.character.avatar,
                isError: true
            };
            this.hideTypingIndicator();
            this.appendMessageToUI(errorMessage);
        } finally {
            this.isAITyping = false;
            this.waitingMessages = [];
        }
    }

    searchEmoji(keyword) {
        if (!keyword || !window.appData.emojis || window.appData.emojis.length === 0) {
            return null;
        }
        const lowerCaseKeyword = keyword.toLowerCase();
        let foundEmoji = window.appData.emojis.find(e => e.name.toLowerCase() === lowerCaseKeyword);
        if (foundEmoji) return foundEmoji;
        foundEmoji = window.appData.emojis.find(e => e.name.toLowerCase().includes(lowerCaseKeyword));
        if (foundEmoji) return foundEmoji;
        return null;
    }
    
    // ===== [DB] AI接口调用 (已升级到 Dexie.js) =====
    async callAI(userMessage, messageContext) {
        const apiSettings = await this.getAPISettings(); // [DB] 添加 await
        if (!apiSettings || !apiSettings.apiKey || !apiSettings.model) {
            throw new Error('API配置不完整');
        }

        const prompt = this.buildPrompt(userMessage, messageContext);
        
        if (apiSettings.type === 'openai') {
            return await this.callOpenAI(apiSettings, prompt);
        } else if (apiSettings.type === 'gemini') {
            return await this.callGemini(apiSettings, prompt);
        } else {
            throw new Error('不支持的API类型');
        }
    }

    buildPrompt(userMessage, messageContext) {
        const { character, userProfile, chatHistory } = messageContext;

        let systemPrompt = '';
        if (character?.settings) {
            systemPrompt += `# 角色设定\n${character.settings}\n\n`;
        } else {
            systemPrompt += `# 角色设定\n你是${character.name}，请保持角色的一致性。\n\n`;
        }
        if (userProfile?.settings) {
            systemPrompt += `# 用户设定\n${userProfile.settings}\n\n`;
        }
        systemPrompt += `# 基本信息\n角色名: ${character.name}\n`;
        if (character.gender) systemPrompt += `角色性别: ${character.gender}\n`;
        if (character.age) systemPrompt += `角色年龄: ${character.age}\n`;
        systemPrompt += `用户名: ${userProfile.name}\n`;
        if (userProfile.gender) systemPrompt += `用户性别: ${userProfile.gender}\n`;
        if (userProfile.age) systemPrompt += `用户年龄: ${userProfile.age}\n\n`;

        // ================== 【核心修改：全新的工具使用规则】 ==================
    systemPrompt += `# 工具使用与输出格式规则 (!!! 必须严格遵守)\n`;
    systemPrompt += `你的所有回复都必须是一个 JSON 对象。这个 JSON 对象包含一个名为 "actions" 的数组。\n`;
    systemPrompt += `数组中的每个元素都是一个动作对象，它必须包含 "type" 和 "content" 两个字段。\n`;
    systemPrompt += `1.  如果想发送文字，动作格式为: { "type": "text", "content": "你想说的文字内容" }\n`;
    systemPrompt += `2.  如果想发送表情，动作格式为: { "type": "emoji", "content": "表情的准确名称" }\n`;
    
    if (window.appData.emojis && window.appData.emojis.length > 0) {
        const emojiNames = window.appData.emojis.map(e => e.name).join(', ');
        systemPrompt += `\n# 可用的表情名称列表\n你只能从以下列表中选择表情名称: ${emojiNames}\n`;
    }

    systemPrompt += `\n# 示例\n`;
    systemPrompt += `如果用户说“你好”，你想回复“你好呀！”，并发送一个“开心”的表情，你应该返回如下的JSON:\n`;
    systemPrompt += `\`\`\`json\n`;
    systemPrompt += `{\n  "actions": [\n    { "type": "text", "content": "你好呀！" },\n    { "type": "emoji", "content": "开心" }\n  ]\n}\n`;
    systemPrompt += `\`\`\`\n`;
    systemPrompt += `记住，你的最终输出必须是且仅是这个JSON对象，不要在JSON前后添加任何多余的文字或解释。\n\n`;
    // ================== 【修改结束】 ==================


        const recentHistory = chatHistory.slice(-8);
        if (recentHistory.length > 1) {
            systemPrompt += `# 对话历史\n`;
            recentHistory.slice(1).forEach(msg => {
                const speaker = msg.type === 'sent' ? userProfile.name : character.name;
                // [ENHANCEMENT] 修复AI无法理解表情的Bug
                // 建议修改为
const content = msg.isEmoji ? `[发送了一个名为 ${msg.name} 的表情]` : msg.content;
                systemPrompt += `${speaker}: ${content}\n`;
            });
            systemPrompt += `\n`;
        }
        systemPrompt += `请以${character.name}的身份回复${userProfile.name}的消息，保持角色一致性。\n\n`;
        systemPrompt += `${userProfile.name}: ${userMessage}`;
        return systemPrompt;
    }

    async callOpenAI(apiSettings, prompt) {
        const injectSettings = this.getInjectSettings();
        const response = await fetch(`${apiSettings.apiUrl}/v1/chat/completions`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${apiSettings.apiKey}`
            },
            body: JSON.stringify({
                model: apiSettings.model,
                messages: [{ role: 'user', content: prompt }],
                temperature: injectSettings.temperature || 0.7,
                max_tokens: injectSettings.maxResponse || 2000,
                top_p: injectSettings.topP || 0.9,
            })
        });
        if (!response.ok) {
            const errorText = await response.text();
            throw new Error(`HTTP ${response.status}: ${errorText}`);
        }
        const data = await response.json();
        if (!data.choices || !data.choices[0] || !data.choices[0].message) {
             throw new Error('OpenAI API返回格式错误');
        }
        return data.choices[0].message.content.trim();
    }

    async callGemini(apiSettings, prompt) {
        const injectSettings = this.getInjectSettings();
        const response = await fetch(
            `${apiSettings.apiUrl}/models/${apiSettings.model}:generateContent?key=${apiSettings.apiKey}`,
            {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    contents: [{ parts: [{ text: prompt }] }],
                    generationConfig: {
                        temperature: injectSettings.temperature || 0.7,
                        maxOutputTokens: injectSettings.maxResponse || 2000,
                        topP: injectSettings.topP || 0.9
                    }
                })
            }
        );
        if (!response.ok) {
            const errorText = await response.text();
            throw new Error(`HTTP ${response.status}: ${errorText}`);
        }
        const data = await response.json();
        if (!data.candidates || !data.candidates[0] || !data.candidates[0].content) {
            throw new Error('Gemini API返回格式错误');
        }
        return data.candidates[0].content.parts[0].text.trim();
    }

    // ===== UI界面更新 =====
    renderChatHistory() {
        if (!this.chatArea) return;
        this.chatArea.innerHTML = '';
        this.chatHistory.forEach(message => { this.appendMessageToUI(message, false); });
        this.scrollToBottom();
    }

    renderEmojiPanel() {
        const panelGrid = this.emojiPanel?.querySelector('.emoji-grid');
        if (!panelGrid) return;

        panelGrid.innerHTML = '';

        const openManagerBtn = document.createElement('div');
        openManagerBtn.className = 'emoji-item';
        openManagerBtn.id = 'btn-open-emoji-management';
        openManagerBtn.innerHTML = '<i class="fa-solid fa-plus"></i>';
        
        openManagerBtn.addEventListener('click', () => {
            const emojiManagementPage = document.getElementById('page-emoji-management');
            if (emojiManagementPage) {
                if (typeof renderEmojiManagementGrid === 'function') {
                    renderEmojiManagementGrid();
                }
                emojiManagementPage.classList.add('active');
                this.closeEmojiPanel(); 
            }
        });
        panelGrid.appendChild(openManagerBtn);

        window.appData.emojis.forEach(emoji => {
            const emojiCell = document.createElement('div');
            emojiCell.className = 'emoji-item';
            
            const img = document.createElement('img');
            img.src = emoji.data;
            img.alt = emoji.name;
            emojiCell.appendChild(img);

            emojiCell.addEventListener('click', () => {
                this.sendEmojiMessage(emoji);
            });

            panelGrid.appendChild(emojiCell);
        });
    }

    async sendEmojiMessage(emoji) { // [DB] 添加 async
        if (!this.currentCharacterId) return;

        const emojiMessage = {
            id: Date.now(),
            type: 'sent',
            isEmoji: true,
            content: emoji.data,
            name: emoji.name, // [ENHANCEMENT] 存储表情名称
            timestamp: new Date().toISOString(),
            avatar: this.currentUserProfile.avatar || 'https://i.imgur.com/uG2g8xX.png'
        };

        this.chatHistory.push(emojiMessage);
        await this.saveCurrentChat(); // [DB] 添加 await

        this.appendMessageToUI(emojiMessage);
    }

    appendMessageToUI(message, shouldScroll = true) {
        if (!this.chatArea) return;
        const messageElement = this.createMessageElement(message);
        this.chatArea.appendChild(messageElement);
        if (shouldScroll) this.scrollToBottom();
    }

    createMessageElement(message) {
        const messageDiv = document.createElement('div');
        messageDiv.className = `message-bubble ${message.type} ${message.isError ? 'error' : ''}`;
        messageDiv.dataset.messageId = message.id;

        const contentDiv = document.createElement('div');
        contentDiv.className = 'message-content';

        if (message.isEmoji) {
            contentDiv.classList.add('is-emoji-message');
            const img = document.createElement('img');
            img.src = message.content;
            img.alt = 'emoji';
            img.className = 'message-emoji-img';
            contentDiv.appendChild(img);
        } else {
            const textP = document.createElement('p');
            textP.textContent = message.content;
            contentDiv.appendChild(textP);
        }

        if (message.type === 'received') {
            const avatar = document.createElement('img');
            avatar.src = message.avatar || 'https://i.imgur.com/Jz9v5aB.png';
            avatar.alt = 'avatar';
            avatar.className = 'message-avatar';
            messageDiv.appendChild(avatar);
            messageDiv.appendChild(contentDiv);
        } else if (message.type === 'sent') {
            const avatar = document.createElement('img');
            avatar.src = this.currentUserProfile.avatar || 'https://i.imgur.com/uG2g8xX.png';
            avatar.alt = 'avatar';
            avatar.className = 'message-avatar';
            messageDiv.appendChild(contentDiv);
            messageDiv.appendChild(avatar);
        }
        
        return messageDiv;
    }

    showTypingIndicator() {
        if (!this.chatArea) return;
        const existingIndicator = this.chatArea.querySelector('.typing-indicator');
        if (existingIndicator) existingIndicator.remove();

        const typingDiv = document.createElement('div');
        typingDiv.className = 'message-bubble received typing-indicator';
        typingDiv.innerHTML = `
            <img src="${this.currentCharacter.avatar}" alt="avatar" class="message-avatar">
            <div class="message-content">
                <p>正在输入<span class="typing-dots">...</span></p>
            </div>
        `;
        this.chatArea.appendChild(typingDiv);
        this.scrollToBottom();
    }

    hideTypingIndicator() {
        if (!this.chatArea) return;
        const typingIndicator = this.chatArea.querySelector('.typing-indicator');
        if (typingIndicator) typingIndicator.remove();
    }

    updateChatHeader() {
        if (this.headerName && this.currentCharacter) {
            this.headerName.textContent = this.currentCharacter.name;
        }
    }

    scrollToBottom() {
        if (this.chatArea) {
            setTimeout(() => { this.chatArea.scrollTop = this.chatArea.scrollHeight; }, 100);
        }
    }

    // ===== 事件绑定 =====
    setupChatInterface() {
        if (this.chatInput) {
            this.chatInput.addEventListener('focus', () => {
                if (this.chatPage) {
                    this.chatPage.classList.add('keyboard-active');
                    this.scrollToBottom();
                }
            });
    
            this.chatInput.addEventListener('blur', () => {
                if (this.chatPage) {
                    this.chatPage.classList.remove('keyboard-active');
                }
            });
    
            this.chatInput.addEventListener('input', () => {
                const textarea = this.chatInput;
                textarea.style.height = 'auto';
                textarea.style.height = `${textarea.scrollHeight}px`;
    
                const maxHeight = parseInt(getComputedStyle(textarea).maxHeight, 10);
                if (textarea.scrollHeight >= maxHeight) {
                    textarea.style.overflowY = 'auto';
                } else {
                    textarea.style.overflowY = 'hidden';
                }

                if (textarea.value.trim().length > 0) {
                    this.toggleBatchActions(true);
                } else {
                    if (this.waitingMessages.length === 0) {
                        this.toggleBatchActions(false);
                    }
                }
            });
    
            this.chatInput.addEventListener('keypress', (e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    if (!this.isAITyping) {
                        this.confirmAndSendBatch();
                    }
                }
            });
        }
    
        if (this.sendButton) {
            this.sendButton.addEventListener('click', () => {
                if (!this.isAITyping) {
                   this.confirmAndSendBatch();
                }
            });
        }

        if (this.smileIcon) {
            this.smileIcon.addEventListener('click', () => {
                const isPanelVisible = this.emojiPanel.classList.contains('visible');
                if (isPanelVisible) {
                    this.closeEmojiPanel();
                } else {
                    this.renderEmojiPanel();
                    this.emojiPanel.classList.add('visible');
                    this.smileIcon.classList.add('active');
                    if (this.chatInput) {
                        this.chatInput.blur();
                    }
                }
            });
        }
    }

    bindEvents() {
        document.body.addEventListener('click', (e) => {
            const chatItem = e.target.closest('.chat-item[data-char-id]');
            if (chatItem) {
                const mainChatList = document.querySelector('#page-messages .chat-list');
                if (mainChatList && mainChatList.contains(chatItem)) {
                    const charId = chatItem.dataset.charId;
                    const character = window.appData.characters.find(c => c.id == charId);
                    const userProfile = window.getActiveUserProfile();
                    if (character && userProfile) {
                        this.openChat(charId, character, userProfile);
                    }
                }
            }
        });

        if (this.chatArea) {
            this.chatArea.addEventListener('click', () => {
                this.closeEmojiPanel();
            });
        }

        const menuBtn = document.getElementById('chat-interface-menu-btn');
        if (menuBtn) {
            menuBtn.addEventListener('click', () => {
                if (!this.currentCharacterId) return;
                this.openChatSettings();
            });
        }
        
        if (this.btnWaitSend) {
            this.btnWaitSend.addEventListener('click', () => this.waitAndSend());
        }
        if (this.btnConfirmSend) {
            this.btnConfirmSend.addEventListener('click', () => this.confirmAndSendBatch());
        }
    }
    
    // ===== [DB] 辅助方法 (已升级到 Dexie.js) =====
    async saveCurrentChat() { // [DB] 添加 async
        if (this.currentCharacterId) {
            this.allChats[this.currentCharacterId] = this.chatHistory;
            await this.saveChatHistory(); // [DB] 添加 await
        }
    }

    async getAPISettings() { // [DB] 添加 async
        const settings = await localDB.getItem('aiChatApiSettings_v2'); // [DB] 使用 localDB
        if (!settings || !settings.configurations || !settings.activeConfigurationId) return null;
        return settings.configurations.find(c => c.id == settings.activeConfigurationId);
    }

    getInjectSettings() {
        const activePromptId = window.appData.activePromptId;
        const prompt = window.appData.prompts?.find(p => p.id == activePromptId);
        return prompt?.settings || { temperature: 0.7, maxResponse: 2000, topP: 0.9 };
    }

    // [ENHANCEMENT] 删除聊天会话的方法 (已升级)
    deleteChatConversation(characterId) {
        if (!characterId) return;

        showCustomConfirm({
            title: '删除对话',
            message: '确定要删除这个对话吗？聊天记录将被清空，但角色本身不会被删除。',
            onConfirm: async () => { // [DB] 添加 async
                delete this.allChats[characterId];
                await this.saveChatHistory(); // [DB] 添加 await
                renderChatList();
                if (this.currentCharacterId == characterId && this.chatPage) {
                    this.chatPage.classList.remove('active');
                    this.currentCharacterId = null;
                }
            }
        });
    }

    openChatSettings() {
        if (!this.currentCharacter) return;
        const charChatSettingsPage = document.getElementById('page-char-chat-settings');
        if (!charChatSettingsPage) return;
        const title = document.getElementById('char-chat-settings-title');
        const avatar = document.getElementById('chat-settings-char-avatar-2');
        const name = document.getElementById('chat-settings-char-name-2');
        if (title) title.textContent = `${this.currentCharacter.name} - 聊天设置`;
        if (avatar) avatar.src = this.currentCharacter.avatar;
        if (name) name.textContent = this.currentCharacter.name;
        charChatSettingsPage.classList.add('active');
    }
    
    clearCurrentChat() {
        if (!this.currentCharacterId) return;

        showCustomConfirm({
            title: '清空聊天记录',
            message: '确定要清空当前聊天记录吗？此操作不可逆。',
            onConfirm: async () => { // [DB] 添加 async
                this.chatHistory = [];
                delete this.allChats[this.currentCharacterId];
                await this.saveChatHistory(); // [DB] 添加 await
                await this.addWelcomeMessage(); // [DB] 添加 await
                this.renderChatHistory();
            }
        });
    }

    exportChatHistory() {
        if (!this.currentCharacterId) return;
        const chatData = {
            character: this.currentCharacter,
            user: this.currentUserProfile,
            messages: this.chatHistory,
            exportTime: new Date().toISOString()
        };
        const blob = new Blob([JSON.stringify(chatData, null, 2)], { type: 'application/json' });
        const link = document.createElement('a');
        link.href = URL.createObjectURL(blob);
        link.download = `chat-${this.currentCharacter.name}-${Date.now()}.json`;
        link.click();
        URL.revokeObjectURL(link.href);
    }
}

// ▼▼▼ 核心修改：从这里开始 ▼▼▼

// 1. 【新增】将 statusBar.js 的功能函数整体移动到这里
function initializeStatusBar(statusBarElement) {
    // 检查元素是否存在，防止后续代码报错
    if (!statusBarElement) {
        console.error("Status bar element not found for initialization.");
        return;
    }

    // 在指定的 statusBarElement 内部查找元素
    const timeElement = statusBarElement.querySelector('#status-bar-time');
    const batteryLiquid = statusBarElement.querySelector('#battery-capsule-liquid');
    const batteryLevelText = statusBarElement.querySelector('#battery-capsule-level');
    const batteryCapsule = statusBarElement.querySelector('#battery-capsule');
    const modelStatusKey = statusBarElement.querySelector('#model-status-key');

    // 状态栏功能函数
    function updateClock() { 
        if(!timeElement) return; 
        const beijingTime = new Date().toLocaleString('en-GB', { 
            timeZone: 'Asia/Shanghai', 
            hour: '2-digit', 
            minute: '2-digit', 
            hour12: false 
        }); 
        timeElement.textContent = beijingTime; 
    } 

    function setupBattery() {
        if ('getBattery' in navigator) { 
            navigator.getBattery().then(battery => { 
                const updateBatteryStatus = () => { 
                    if(!batteryLevelText || !batteryLiquid) return; 
                    const level = Math.round(battery.level * 100); 
                    batteryLevelText.textContent = level; 
                    batteryLiquid.style.width = `${100 - level}%`; 
                }; 
                updateBatteryStatus(); 
                battery.addEventListener('levelchange', updateBatteryStatus); 
                battery.addEventListener('chargingchange', updateBatteryStatus); 
            }).catch(e => {
                if(batteryCapsule) batteryCapsule.style.display = 'none';
            });
        } else {
            if(batteryCapsule) batteryCapsule.style.display = 'none';
        }
    }

    async function updateModelStatusKey() {
        if (!modelStatusKey) return;
        const API_SETTINGS_KEY = 'aiChatApiSettings_v2';
        
        const settings = await localDB.getItem(API_SETTINGS_KEY); 

        if (settings && settings.configurations && settings.activeConfigurationId) {
            const activeConfig = settings.configurations.find(c => c.id == settings.activeConfigurationId);
            if (activeConfig && activeConfig.apiKey && activeConfig.model) {
                modelStatusKey.style.display = 'inline-block';
            } else {
                modelStatusKey.style.display = 'none';
            }
        } else {
            modelStatusKey.style.display = 'none';
        }
    }

    // 初始化和事件监听
    updateClock(); 
    setInterval(updateClock, 30000);
    setupBattery();
    updateModelStatusKey();

    // 监听从API设置页面发来的通知
    document.addEventListener('apiSettingsUpdated', updateModelStatusKey);
}


document.addEventListener('DOMContentLoaded', async () => { // [DB] 添加 async
    
    // 2. 【修改】删除旧的 fetch 逻辑，换成直接调用函数
    const globalStatusBar = document.querySelector('#global-status-bar-container .status-bar');
    if (globalStatusBar) {
        initializeStatusBar(globalStatusBar);
    }
    // ▲▲▲ 修改结束 ▲▲▲
    
    // ===================================================================
    // ==================== 1. ELEMENT SELECTORS =========================
    // ===================================================================
    const appContainer = document.querySelector('.app-container');
    const navButtons = document.querySelectorAll('.nav-button');
    const pages = document.querySelectorAll('.page');
    const closeSidebarBtn = document.getElementById('close-sidebar-btn');
    const sidebarOverlay = document.querySelector('.sidebar-overlay');
    const openSidebarTriggers = document.querySelectorAll('.js-open-sidebar');
    const chatListContainer = document.querySelector('.chat-list');
    const defaultGroupContactsContainer = document.getElementById('default-group-contacts');
    const defaultGroupCount = document.getElementById('default-group-count');
    const contactGroupsContainer = document.querySelector('.contact-groups');
    const contactTabs = document.querySelectorAll('.contact-tab-btn');
    const tabContents = document.querySelectorAll('.contact-tab-content');
    const userSettingsPage = document.getElementById('page-user-settings');
    const characterSettingsPage = document.getElementById('page-character-settings');
    const dataManagementPage = document.getElementById('page-data-management');
    const apiSettingsPage = document.getElementById('page-api-settings');
    const injectPage = document.getElementById('page-inject');
    const favoritesPage = document.getElementById('page-favorites');
    const beautifyPage = document.getElementById('page-beautify');
    const walletPage = document.getElementById('page-wallet');
    const specialPage = document.getElementById('page-special');
    const chatInterfacePage = document.getElementById('page-chat-interface');
    const chatInterfaceBackBtn = document.getElementById('chat-interface-back-btn');
    const injectMaxContextValue = document.getElementById('inject-max-context');
    const injectMaxContextSlider = document.getElementById('inject-max-context-slider');
    const injectMaxResponseValue = document.getElementById('inject-max-response');
    const injectMaxResponseSlider = document.getElementById('inject-max-response-slider');
    const injectTempSlider = document.getElementById('inject-temp-slider');
    const injectTempValue = document.getElementById('inject-temp-value');
    const injectTopPSlider = document.getElementById('inject-top-p-slider');
    const injectTopPValue = document.getElementById('inject-top-p-value');
    const injectAbilitySelect = document.getElementById('inject-ability-select');
    const injectModeSelect = document.getElementById('inject-mode-select');
    const btnNewPromptIcon = document.getElementById('btn-new-prompt-icon');
    const btnDeletePrompt = document.getElementById('btn-delete-prompt');
    const btnSavePrompt = document.getElementById('btn-save-prompt');
    const promptSelect = document.getElementById('prompt-select');
    const sidebarProfileLink = document.getElementById('sidebar-profile-link');
    const userAvatarPreview = document.getElementById('user-avatar-preview');
    const userAvatarInput = document.getElementById('user-avatar-input');
    const sidebarAvatar = document.querySelector('#sidebar-profile-link .avatar');
    const headerAvatar = document.querySelector('#page-messages .user-info .avatar');
    const feedAvatar = document.getElementById('feed-avatar');
    const inputName = document.getElementById('input-name');
    const inputGender = document.getElementById('input-gender');
    const inputBirthday = document.getElementById('input-birthday');
    const inputAge = document.getElementById('input-age');
    const textareaSettings = document.getElementById('textarea-settings');
    const inputSignature = document.getElementById('input-signature');
    const userProfileTagsContainer = document.getElementById('user-profile-tags');
    const userSettingsDeleteBtn = document.getElementById('user-settings-delete-btn');
    const userSettingsSaveBtn = document.getElementById('user-settings-save-btn');
    const addUserProfileBtn = document.getElementById('add-user-profile-btn');
    const toggleGlobalApply = document.getElementById('toggle-global-apply');
    const characterBindingContainer = document.getElementById('character-binding-container');
    const bindCharacterSelect = document.getElementById('bind-character-select');
    const sidebarProfileName = document.querySelector('#sidebar-profile-link .profile-name');
    const sidebarProfileStatus = document.querySelector('#sidebar-profile-link .profile-status');
    const headerUsername = document.querySelector('.header-username');
    const feedUsername = document.querySelector('#page-feed .feed-user-info span');
    const charAvatarPreview = document.getElementById('char-avatar-preview');
    const charAvatarInput = document.getElementById('char-avatar-input');
    const boundUserInfoCard = document.getElementById('bound-user-info-card');
    const boundUserName = document.getElementById('bound-user-name');
    const characterSettingsForm = { name: document.getElementById('input-char-name'), gender: document.getElementById('input-char-gender'), birthday: document.getElementById('input-char-birthday'), age: document.getElementById('input-char-age'), settings: document.getElementById('textarea-char-settings') };
    const characterHomepagePage = document.getElementById('page-character-homepage');
    const characterHomepageBackBtn = document.getElementById('character-homepage-back-btn');
    const characterHomepageSaveBtn = document.getElementById('character-homepage-save-btn');
    const charHomepageAvatarPreview = document.getElementById('char-homepage-avatar-preview');
    const charHomepageAvatarInput = document.getElementById('char-homepage-avatar-input');
    const boundUserInfoCardHomepage = document.getElementById('bound-user-info-card-homepage');
    const boundUserNameHomepage = document.getElementById('bound-user-name-homepage');
    const characterHomepageForm = { name: document.getElementById('input-char-homepage-name'), gender: document.getElementById('input-char-homepage-gender'), birthday: document.getElementById('input-char-homepage-birthday'), age: document.getElementById('input-char-homepage-age'), settings: document.getElementById('textarea-char-homepage-settings') };
    const sidebarDataLink = document.getElementById('sidebar-data-link');
    const btnClearData = document.getElementById('btn-clear-data');
    const sidebarInjectLink = document.getElementById('sidebar-inject-link');
    const sidebarFavoritesLink = document.getElementById('sidebar-favorites-link');
    const sidebarBeautifyLink = document.getElementById('sidebar-beautify-link');
    const sidebarWalletLink = document.getElementById('sidebar-wallet-link');
    const sidebarSpecialLink = document.getElementById('sidebar-special-link');
    const sidebarApiLink = document.getElementById('sidebar-api-link');
    const apiSettingsFormEl = document.getElementById('api-settings-form');
    const apiConfigSelect = document.getElementById('api-config-select');
    const apiTypeSelect = document.getElementById('api-type-select');
    const apiUrlInput = document.getElementById('api-url');
    const apiKeyInput = document.getElementById('api-key');
    const modelSelect = document.getElementById('model-select');
    const btnNewConfig = document.getElementById('btn-new-config-icon');
    const fetchModelsButtonNew = document.getElementById('fetch-models-button-new');
    const btnDeleteConfig = document.getElementById('btn-delete-config');
    const btnSaveConfig = document.getElementById('btn-save-config');
    const openaiModelsGroup = document.getElementById('openai-models');
    const geminiModelsGroup = document.getElementById('gemini-models');
    const modalContainer = document.getElementById('modal-container');
    const weatherModal = document.getElementById('weather-modal');
    const locationModal = document.getElementById('location-modal');
    const statusModal = document.getElementById('status-modal');
    const clearDataModal = document.getElementById('clear-data-modal');
    const openWeatherModalBtn = document.getElementById('btn-open-weather-modal');
    const openLocationModalBtn = document.getElementById('btn-open-location-modal');
    const headerStatusTrigger = document.getElementById('header-status-trigger');
    const headerStatusText = document.getElementById('header-status-text');
    const weatherOptionsGrid = document.getElementById('weather-options-grid');
    const locationCardsContainer = document.getElementById('location-cards-container');
    const statusOptionsGrid = document.getElementById('status-options-grid');
    const addLocationBtn = document.getElementById('btn-add-location');
    const closeButtons = document.querySelectorAll('.modal-close-btn');
    const clearDataConfirmInput = document.getElementById('clear-data-confirm-input');
    const confirmClearDataBtn = document.getElementById('confirm-clear-data-btn');
    const actionGrids = document.querySelectorAll('.actions-grid');
    const headerPlusBtn = document.getElementById('header-plus-btn');
    const headerPopoverMenu = document.getElementById('header-popover-menu');
    const cropperModal = document.getElementById('cropper-modal');
    const imageToCrop = document.getElementById('image-to-crop');
    const confirmCropBtn = document.getElementById('confirm-crop-btn');
    const cancelCropBtn = document.getElementById('cancel-crop-btn');
    const charChatSettingsPage = document.getElementById('page-char-chat-settings');
    const charChatSettingsBackBtn = document.getElementById('char-chat-settings-back-btn');
    const clearChatHistoryBtn = document.getElementById('clear-chat-history-btn');
    const exportChatHistoryBtn = document.getElementById('export-chat-history-btn');
    const editCharacterHomepageBtn = document.getElementById('edit-character-homepage-btn');
    const fullscreenEditorPage = document.getElementById('page-fullscreen-editor');
    const fullscreenEditorTextarea = document.getElementById('fullscreen-editor-textarea');
    const fullscreenEditorBackBtn = document.getElementById('fullscreen-editor-back-btn');
    const emojiManagementPage = document.getElementById('page-emoji-management');
    const btnOpenEmojiManagement = document.getElementById('btn-open-emoji-management');
    const emojiManagementBackBtn = document.getElementById('emoji-management-back-btn');
    const btnUploadEmoji = document.getElementById('btn-upload-emoji');
    const emojiUploadInput = document.getElementById('emoji-upload-input');
    const webEmojiModal = document.getElementById('web-emoji-modal');
    const webEmojiUrlInput = document.getElementById('web-emoji-url-input');
    const confirmAddWebEmojiBtn = document.getElementById('confirm-add-web-emoji-btn');

    // ===================================================================
    // ===================================================================
    // ==================== 2. STATE MANAGEMENT ==========================
    // ===================================================================
    const STORAGE_KEY = 'felotusAppData';
    window.appData = {};
    window.chatManager = new ChatManager();
    let newCharacterAvatarData = null;
    let newUserAvatarData = null;
    let currentCropContext = null; 
    let cropper = null;
    let currentEditingTextarea = null;
    let isEmojiSelectionMode = false;
    let selectedEmojiIds = [];

    // ================== 【核心修复】 ==================
    // 1. 先把ID生成好，存成常量
    const defaultPromptId1 = `prompt_${Date.now()}_1`;
    const defaultPromptId2 = `prompt_${Date.now()}_2`;

    // 2. 在 initialData 对象里使用这些常量
    const initialData = {
        userProfiles: [{ id: 'default', name: '用户', isDefault: true, avatar: 'https://i.imgur.com/uG2g8xX.png', gender: '女', birthday: '', age: '', settings: '', isGlobal: true, boundCharacterId: null }],
        activeUserProfileId: 'default',
        prompts: [
            { id: defaultPromptId1, name: '聊天默认提示词', settings: { maxContext: 99000, maxResponse: 9000, temperature: 0.75, topP: 0.75, ability: 'auto', mode: 'chat' }},
            { id: defaultPromptId2, name: '剧情默认提示词', settings: { maxContext: 199000, maxResponse: 30000, temperature: 0.85, topP: 0.85, ability: 'auto', mode: 'story' }}
        ],
        activePromptId: defaultPromptId1, // 确保这里用的是第一个提示词的ID
        globalSignature: '', 
        characters: [],
        weather: { options: ['☀️', '⛅️', '☁️', '🌧️', '❄️', '⚡️'], selected: '☀️' },
        locations: [],
        status: { options: ['在线', '离开', '请勿打扰', '听歌中', 'emo中', '恋爱中', '睡觉中'], selected: '在线' },
        injectionSettings: { maxContext: 99000, maxResponse: 9000, temperature: 0.75, topP: 0.75, ability: 'auto', mode: 'chat' },
        emojis: []
    };
    // ================== 【修复结束】 ==================


    window.getActiveUserProfile = () => {
        return window.appData.userProfiles.find(p => p.id === window.appData.activeUserProfileId) || window.appData.userProfiles[0];
    }

    function updateUserAvatars(avatarUrl) {
        const activeProfile = getActiveUserProfile();
        const finalAvatarUrl = avatarUrl || (activeProfile ? activeProfile.avatar : null) || 'https://i.imgur.com/uG2g8xX.png';
        if (userAvatarPreview) userAvatarPreview.src = finalAvatarUrl;
        if (sidebarAvatar) sidebarAvatar.src = finalAvatarUrl;
        if (headerAvatar) headerAvatar.src = finalAvatarUrl;
        if (feedAvatar) feedAvatar.src = finalAvatarUrl;
    }

    // [DB] 数据存取函数 (已升级到 Dexie.js)
    async function saveData() {
        await localDB.setItem(STORAGE_KEY, window.appData);
    }

    async function loadData() {
        try {
            const savedData = await localDB.getItem(STORAGE_KEY);
            if (savedData) {
                const parsedData = savedData; // Dexie 自动处理 JSON
                window.appData = { ...initialData, ...parsedData };
                window.appData.userProfiles = parsedData.userProfiles && parsedData.userProfiles.length > 0 
                    ? parsedData.userProfiles 
                    : [...initialData.userProfiles];
                window.appData.characters = parsedData.characters || [];
                window.appData.emojis = parsedData.emojis || [];
            } else {
                window.appData = { ...initialData };
            }
            
            loadUserProfileDetails();
            renderUserProfileTags();
            if (inputSignature) inputSignature.value = window.appData.globalSignature || '';
            
            updateHeaderStatus();
            renderWeatherOptions();
            renderLocationCards();
            renderStatusOptions();
        
        // ▼▼▼ 把下面这行代码删除或者注释掉 ▼▼▼
        // renderChatList(); // <-- 就是它！先让它别在这里执行
        // ▲▲▲ 修改结束 ▲▲▲

        renderContactList();
            updateUserDisplayInfo();
        } catch (error) {
            console.error('Error loading data:', error);
            window.appData = { ...initialData };
            try {
                renderChatList();
                renderContactList();
                updateUserDisplayInfo();
            } catch (retryError) {
                console.error('Error in fallback initialization:', retryError);
            }
        }
    }

    // ===================================================================
    // ==================== 3. UI RENDERING FUNCTIONS ====================
    // ===================================================================
    function renderUserProfileTags() {
        if (!userProfileTagsContainer) return;
        userProfileTagsContainer.innerHTML = '';
        window.appData.userProfiles.forEach(profile => {
            const tag = document.createElement('span');
            tag.className = 'tag';
            tag.textContent = profile.name;
            tag.dataset.id = profile.id;
            if (profile.id === window.appData.activeUserProfileId) {
                tag.classList.add('active');
            }
            tag.addEventListener('click', () => {
                window.appData.activeUserProfileId = profile.id;
                loadUserProfileDetails();
                renderUserProfileTags();
            });
            userProfileTagsContainer.appendChild(tag);
        });
    }

    function loadUserProfileDetails() {
        const profile = getActiveUserProfile();
        if (!profile) return;
        if (inputName) inputName.value = profile.name || '';
        if (inputGender) inputGender.value = profile.gender || '女';
        if (inputBirthday) inputBirthday.value = profile.birthday || '';
        if (inputAge) inputAge.value = profile.age || '';
        if (textareaSettings) textareaSettings.value = profile.settings || '';
        updateUserAvatars(profile.avatar);
        if (userSettingsDeleteBtn) {
            userSettingsDeleteBtn.style.display = profile.isDefault ? 'none' : 'inline-block';
        }
        updateUserDisplayInfo();
        loadScopeSettingsUI();
    }

    function saveActiveUserProfileDetails() {
        const profile = getActiveUserProfile();
        if (!profile) return;
        if (inputName) profile.name = inputName.value;
        if (inputBirthday) profile.birthday = inputBirthday.value;
        if (inputAge) profile.age = inputAge.value;
        if (textareaSettings) profile.settings = textareaSettings.value;
        if (inputSignature) window.appData.globalSignature = inputSignature.value;

        if (toggleGlobalApply) {
            profile.isGlobal = toggleGlobalApply.checked;
            profile.boundCharacterId = profile.isGlobal ? null : (bindCharacterSelect ? bindCharacterSelect.value : null);
        }

        if (newUserAvatarData) {
            profile.avatar = newUserAvatarData;
            newUserAvatarData = null;
        }
        saveData();
        renderUserProfileTags();
        updateUserDisplayInfo();
    }

    function updateUserDisplayInfo() {
        const profile = getActiveUserProfile();
        if (!profile) return;
        if (sidebarProfileName) sidebarProfileName.textContent = profile.name;
        if (headerUsername) headerUsername.textContent = profile.name;
        if (feedUsername) feedUsername.textContent = profile.name;
        if (sidebarProfileStatus) {
            const signature = window.appData.globalSignature || '此处展示个性签名';
            sidebarProfileStatus.textContent = signature.length > 13 ? signature.substring(0, 13) + '…' : signature;
        }
    }
    
    function renderChatList() {
    if (!chatListContainer) return;
    chatListContainer.innerHTML = '';

    // 这是写死的群聊，保持原样
    const groupChatItemHTML = `
        <div class="chat-item-swipe-container">
            <div class="chat-item">
                <div class="avatar-group-logo">LOG</div>
                <div class="chat-details">
                    <div class="chat-title">相亲相爱一家人</div>
                    <div class="chat-message">AI助手: @全体成员 今天...</div>
                </div>
                <div class="chat-meta">06/05 <i class="fa-solid fa-bell-slash"></i></div>
            </div>
        </div>`;
    chatListContainer.insertAdjacentHTML('beforeend', groupChatItemHTML);

    const characterIdsWithChat = Object.keys(window.chatManager.allChats);

    window.appData.characters
        .filter(char => characterIdsWithChat.includes(String(char.id)))
        .forEach(char => {
            const chatHistory = window.chatManager.allChats[char.id];
            let lastMessage = '我们已经是好友了，现在开始聊天吧！';
            if (chatHistory && chatHistory.length > 0) {
                const lastMsgObj = chatHistory[chatHistory.length - 1];
                if(lastMsgObj.isEmoji) {
                    lastMessage = '[表情]';
                } else {
                    lastMessage = lastMsgObj.content;
                }
            }

            // ==================【核心修复在这里】==================
            // 这段 HTML 结构现在与 style.css 完全匹配
            const chatItemHTML = `
                <div class="chat-item-swipe-container" data-char-id="${char.id}">
                    <div class="chat-item-actions">
                        <button class="swipe-action-btn pin">置顶</button>
                        <button class="swipe-action-btn delete">删除</button>
                    </div>
                    <div class="chat-item" data-char-id="${char.id}">
                        <img src="${char.avatar}" alt="avatar">
                        <div class="chat-details">
                            <div class="chat-title">${char.name}</div>
                            <div class="chat-message">${lastMessage.substring(0, 20)}${lastMessage.length > 20 ? '...' : ''}</div>
                        </div>
                        <div class="chat-meta">${char.creationTime}</div>
                    </div>
                </div>`;
            // =======================================================
            chatListContainer.insertAdjacentHTML('beforeend', chatItemHTML);
        });
}

    function renderContactList() { 
        if (!defaultGroupContactsContainer || !defaultGroupCount) return; 
        defaultGroupContactsContainer.innerHTML = ''; 
        defaultGroupCount.textContent = window.appData.characters.length; 
        window.appData.characters.forEach(char => { 
            const contactItemHTML = `<div class="chat-item" data-char-id="${char.id}"><img src="${char.avatar}" alt="avatar"><div class="chat-details"><div class="chat-title">${char.name}</div></div></div>`; 
            defaultGroupContactsContainer.insertAdjacentHTML('beforeend', contactItemHTML); 
        }); 
    }

    function renderStatusOptions() {
        if (!statusOptionsGrid) return;
        statusOptionsGrid.innerHTML = '';
        window.appData.status.options.forEach(statusText => {
            const btn = document.createElement('button');
            btn.className = 'status-option-btn';
            btn.textContent = statusText;
            if (statusText === window.appData.status.selected) {
                btn.classList.add('active');
            }
            btn.addEventListener('click', () => {
                window.appData.status.selected = statusText;
                saveData();
                updateHeaderStatus();
                renderStatusOptions();
            });
            addLongPressListener(btn, () => {
                showCustomConfirm({
                    title: '删除状态',
                    message: `确定要删除状态 "${statusText}" 吗？`,
                    onConfirm: () => {
                        window.appData.status.options = window.appData.status.options.filter(s => s !== statusText);
                        if (window.appData.status.selected === statusText) {
                            window.appData.status.selected = window.appData.status.options[0] || '在线';
                        }
                        saveData();
                        updateHeaderStatus();
                        renderStatusOptions();
                    }
                });
            });
            statusOptionsGrid.appendChild(btn);
        });
        const addBtn = document.createElement('button');
        addBtn.className = 'status-option-btn add-new';
        addBtn.textContent = '+';
        addBtn.addEventListener('click', () => {
            const newStatus = prompt('请输入新状态');
            if (newStatus === null) return;
            if (newStatus.trim() === '') return alert('状态不能为空！');
            if (newStatus.length > 20) return alert('状态内容不能超过20个字！');
            if (window.appData.status.options.includes(newStatus)) return alert('此状态已存在！');
            window.appData.status.options.push(newStatus);
            saveData();
            renderStatusOptions();
        });
        statusOptionsGrid.appendChild(addBtn);
    }

    function renderWeatherOptions() {
        if(!weatherOptionsGrid) return;
        weatherOptionsGrid.innerHTML = '';
        window.appData.weather.options.forEach(icon => {
            const btn = document.createElement('button');
            btn.className = 'weather-option-btn';
            btn.textContent = icon;
            if (icon === window.appData.weather.selected) btn.classList.add('active');
            btn.addEventListener('click', () => {
                window.appData.weather.selected = icon;
                saveData();
                renderWeatherOptions();
            });
            addLongPressListener(btn, () => {
                showCustomConfirm({
                    title: '删除天气',
                    message: `确定要删除天气 "${icon}" 吗？`,
                    onConfirm: () => {
                        window.appData.weather.options = window.appData.weather.options.filter(i => i !== icon);
                        if (window.appData.weather.selected === icon) {
                            window.appData.weather.selected = window.appData.weather.options[0] || null;
                        }
                        saveData();
                        renderWeatherOptions();
                    }
                });
            });
            weatherOptionsGrid.appendChild(btn);
        });
        const addBtn = document.createElement('button');
        addBtn.className = 'weather-option-btn add-new';
        addBtn.textContent = '+';
        addBtn.addEventListener('click', () => {
            const newWeather = prompt('请输入天气');
            if (newWeather && !window.appData.weather.options.includes(newWeather)) {
                window.appData.weather.options.push(newWeather);
                saveData();
                renderWeatherOptions();
            }
        });
        weatherOptionsGrid.appendChild(addBtn);
    }

    function renderLocationCards() {
        if (!locationCardsContainer) return;
        locationCardsContainer.innerHTML = '';
        window.appData.locations.forEach(location => {
            const card = document.createElement('div');
            card.className = 'location-card';
            card.innerHTML = `
                <div class="input-group">
                    <label for="loc-name-${location.id}">名称</label>
                    <input type="text" id="loc-name-${location.id}" value="${location.name}" placeholder="如：家">
                </div>
                <div class="input-group">
                    <label for="loc-addr-${location.id}">地址</label>
                    <input type="text" id="loc-addr-${location.id}" value="${location.address}" placeholder="如：XX省XX市">
                </div>
                <div class="location-card-actions">
                    <button class="location-delete-btn" data-id="${location.id}">删除</button>
                    <div class="location-select-indicator ${location.selected ? 'selected' : ''}" data-id="${location.id}">
                        <i class="fa-solid fa-check"></i>
                    </div>
                </div>
            `;
            card.querySelector(`#loc-name-${location.id}`).addEventListener('change', (e) => {
                location.name = e.target.value;
                saveData();
            });
            card.querySelector(`#loc-addr-${location.id}`).addEventListener('change', (e) => {
                location.address = e.target.value;
                saveData();
            });
            card.querySelector('.location-delete-btn').addEventListener('click', (e) => {
                showCustomConfirm({
                    title: '删除定位',
                    message: `确定要删除定位 "${location.name}" 吗？`,
                    onConfirm: () => {
                        window.appData.locations = window.appData.locations.filter(loc => loc.id !== location.id);
                        saveData();
                        renderLocationCards();
                    }
                });
            });
            card.querySelector('.location-select-indicator').addEventListener('click', () => {
                window.appData.locations.forEach(loc => loc.selected = (loc.id === location.id) ? !loc.selected : false);
                saveData();
                renderLocationCards();
            });
            locationCardsContainer.appendChild(card);
        });
    }

    // ===================================================================
    // ==================== 4. CORE LOGIC & FEATURES =====================
    // ===================================================================
    function showCustomConfirm({ title = '请确认', message, onConfirm, onCancel }) {
        const confirmModal = document.getElementById('custom-confirm-modal');
        const titleEl = document.getElementById('custom-confirm-title');
        const messageEl = document.getElementById('custom-confirm-message');
        const okBtn = document.getElementById('custom-confirm-ok-btn');
        const cancelBtn = document.getElementById('custom-confirm-cancel-btn');

        if (!confirmModal || !titleEl || !messageEl || !okBtn || !cancelBtn) {
            console.error("自定义确认模态框的元素不完整！");
            if (confirm(message)) {
                if (onConfirm) onConfirm();
            } else {
                if (onCancel) onCancel();
            }
            return;
        }

        titleEl.textContent = title;
        messageEl.textContent = message;

        const newOkBtn = okBtn.cloneNode(true);
        const newCancelBtn = cancelBtn.cloneNode(true);
        okBtn.replaceWith(newOkBtn);
        cancelBtn.replaceWith(newCancelBtn);

        newOkBtn.addEventListener('click', () => {
            closeModal();
            if (onConfirm) onConfirm();
        });

        newCancelBtn.addEventListener('click', () => {
            closeModal();
            if (onCancel) onCancel();
        });

        openModal(confirmModal);
    }

    function updateHeaderStatus() { 
        if(headerStatusText) headerStatusText.textContent = window.appData.status.selected; 
    }

    function addLongPressListener(element, callback) { 
        let longPressTimer; 
        const start = (e) => { 
            longPressTimer = setTimeout(callback, 600); 
        }; 
        const cancel = () => clearTimeout(longPressTimer); 
        element.addEventListener('mousedown', start); 
        element.addEventListener('mouseup', cancel); 
        element.addEventListener('mouseleave', cancel); 
        element.addEventListener('touchstart', start, { passive: true });
        element.addEventListener('touchend', cancel); 
    }

    function openModal(modalElement) { 
        if (modalContainer && modalElement) {
            modalContainer.classList.add('visible'); 
            modalElement.classList.add('visible'); 
        }
    }

    function closeModal() { 
        if (modalContainer) {
            modalContainer.classList.remove('visible'); 
            [weatherModal, locationModal, statusModal, clearDataModal, cropperModal, webEmojiModal, document.getElementById('custom-confirm-modal')].forEach(m => { 
                if (m) m.classList.remove('visible'); 
            }); 
        }
    }

    function setupPageTransition(link, page, onBack) {
        if (!link || !page) return;
        
        const backBtn = page.querySelector('.fa-chevron-left');

        link.addEventListener('click', (e) => {
            e.preventDefault();
            page.classList.add('active');
            if (appContainer) appContainer.classList.remove('sidebar-open');
        });

        if (backBtn) {
            backBtn.addEventListener('click', () => {
                page.classList.remove('active');
                if (onBack && typeof onBack === 'function') {
                    onBack();
                }
            });
        }
    }

    function openCharacterEditor(characterId = null) {
        const pageTitle = characterSettingsPage.querySelector('.user-settings-header span');
        const floatingChatBtn = document.getElementById('floating-chat-btn');
        
        Object.values(characterSettingsForm).forEach(input => {
            if (input) input.value = '';
        });
        if (charAvatarPreview) charAvatarPreview.src = 'https://i.imgur.com/Jz9v5aB.png';
        newCharacterAvatarData = null;
        if (charAvatarInput) charAvatarInput.value = null;
        if (boundUserInfoCard) boundUserInfoCard.classList.add('hidden');

        if (characterId) {
            const characterToEdit = window.appData.characters.find(c => c.id == characterId);
            if (!characterToEdit) {
                console.error("要编辑的角色未找到:", characterId);
                return;
            }
            
            if (pageTitle) pageTitle.textContent = `编辑 - ${characterToEdit.name}`;
            characterSettingsForm.name.value = characterToEdit.name;
            characterSettingsForm.gender.value = characterToEdit.gender;
            characterSettingsForm.birthday.value = characterToEdit.birthday;
            characterSettingsForm.age.value = characterToEdit.age;
            characterSettingsForm.settings.value = characterToEdit.settings;
            if (charAvatarPreview) charAvatarPreview.src = characterToEdit.avatar;

            const boundProfile = window.appData.userProfiles.find(p => !p.isGlobal && p.boundCharacterId == characterToEdit.id);
            if (boundProfile && boundUserInfoCard && boundUserName) {
                boundUserName.textContent = boundProfile.name;
                boundUserInfoCard.classList.remove('hidden');
            }
            
            if (floatingChatBtn) {
                floatingChatBtn.disabled = false;
                floatingChatBtn.innerHTML = '<span>发消息</span><svg xmlns="http://www.w3.org/2000/svg" width="1em" height="1em" fill="currentColor" class="send-icon-svg" viewBox="0 0 16 16"><path d="M15.964.686a.5.5 0 0 0-.65-.65L.767 5.855H.766l-.452.18a.5.5 0 0 0-.082.887l.41.26.001.002 4.995 3.178 3.178 4.995.002.002.26.41a.5.5 0 0 0 .886-.083l6-15Zm-1.833 1.89L6.637 10.07l-.215-.338a.5.5 0 0 0-.154-.154l-.338-.215 7.494-7.494 1.178-.471-.47 1.178Z"/></svg>';
            }
            
            characterSettingsPage.dataset.editingId = characterId;

        } else {
            if (pageTitle) pageTitle.textContent = '创建新角色';
            
            if (floatingChatBtn) {
                floatingChatBtn.disabled = true;
                floatingChatBtn.innerHTML = '<span>设置后保存</span><svg xmlns="http://www.w3.org/2000/svg" width="1em" height="1em" fill="currentColor" class="send-icon-svg" viewBox="0 0 16 16"><path d="M15.964.686a.5.5 0 0 0-.65-.65L.767 5.855H.766l-.452.18a.5.5 0 0 0-.082.887l.41.26.001.002 4.995 3.178 3.178 4.995.002.002.26.41a.5.5 0 0 0 .886-.083l6-15Zm-1.833 1.89L6.637 10.07l-.215-.338a.5.5 0 0 0-.154-.154l-.338-.215 7.494-7.494 1.178-.471-.47 1.178Z"/></svg>';
            }
            
            delete characterSettingsPage.dataset.editingId;
        }

        characterSettingsPage.classList.add('active');
    }
    
    function openCharacterHomepage(characterId) {
        if (!characterId || !characterHomepagePage) return;

        const characterToEdit = window.appData.characters.find(c => c.id == characterId);
        if (!characterToEdit) {
            console.error("要编辑的角色未找到:", characterId);
            return;
        }

        characterHomepageForm.name.value = characterToEdit.name;
        characterHomepageForm.gender.value = characterToEdit.gender;
        characterHomepageForm.birthday.value = characterToEdit.birthday;
        characterHomepageForm.age.value = characterToEdit.age;
        characterHomepageForm.settings.value = characterToEdit.settings;
        if (charHomepageAvatarPreview) charHomepageAvatarPreview.src = characterToEdit.avatar;
        
        const boundProfile = window.appData.userProfiles.find(p => !p.isGlobal && p.boundCharacterId == characterToEdit.id);
        if (boundProfile && boundUserInfoCardHomepage && boundUserNameHomepage) {
            boundUserNameHomepage.textContent = boundProfile.name;
            boundUserInfoCardHomepage.classList.remove('hidden');
        } else {
            if (boundUserInfoCardHomepage) boundUserInfoCardHomepage.classList.add('hidden');
        }

        characterHomepagePage.dataset.editingId = characterId;
        characterHomepagePage.classList.add('active');
        
        setTimeout(() => {
            characterHomepagePage.scrollTop = 0;
        }, 100);
    }

    function setupUserSettingsAvatarUpload() {
        if (userAvatarPreview) {
            userAvatarPreview.addEventListener('click', () => userAvatarInput.click());
        }
        if (userAvatarInput) {
            userAvatarInput.addEventListener('change', (event) => {
                const file = event.target.files[0];
                if (file) {
                    currentCropContext = { target: 'user', previewElement: userAvatarPreview };
                    const reader = new FileReader();
                    reader.onload = (e) => {
                        openModal(cropperModal);
                        imageToCrop.src = e.target.result;
                        if (cropper) cropper.destroy();
                        cropper = new Cropper(imageToCrop, {
                            aspectRatio: 1, viewMode: 1, dragMode: 'move', background: false, autoCropArea: 0.8,
                        });
                    };
                    reader.readAsDataURL(file);
                }
            });
        }
    }

    function setupCharacterSettingsPage() {
        if (!characterSettingsPage) return;

        const backBtn = document.getElementById('character-settings-back-btn');
        const saveBtn = document.getElementById('character-settings-save-btn');
        const floatingChatBtn = document.getElementById('floating-chat-btn');

        if (charAvatarPreview) charAvatarPreview.addEventListener('click', () => charAvatarInput.click());
        if (charAvatarInput) {
            charAvatarInput.addEventListener('change', (event) => {
                const file = event.target.files[0];
                if (file) {
                    currentCropContext = { target: 'character', previewElement: charAvatarPreview };
                    const reader = new FileReader();
                    reader.onload = (e) => {
                        openModal(cropperModal);
                        imageToCrop.src = e.target.result;
                        if (cropper) cropper.destroy();
                        cropper = new Cropper(imageToCrop, {
                            aspectRatio: 1, viewMode: 1, dragMode: 'move', background: false, autoCropArea: 0.8,
                        });
                    };
                    reader.readAsDataURL(file);
                }
            });
        }

        if (saveBtn) {
            saveBtn.addEventListener('click', async () => { // [DB] 添加 async
                const name = characterSettingsForm.name.value.trim();
                if (!name) return alert('角色姓名不能为空！');

                const currentlyEditingCharacterId = characterSettingsPage.dataset.editingId;

                if (currentlyEditingCharacterId) {
                    const characterToUpdate = window.appData.characters.find(c => c.id == currentlyEditingCharacterId);
                    if (characterToUpdate) {
                        characterToUpdate.name = name;
                        characterToUpdate.gender = characterSettingsForm.gender.value;
                        characterToUpdate.birthday = characterSettingsForm.birthday.value;
                        characterToUpdate.age = characterSettingsForm.age.value;
                        characterToUpdate.settings = characterSettingsForm.settings.value;
                        if (newCharacterAvatarData) {
                            characterToUpdate.avatar = newCharacterAvatarData;
                        }
                        alert(`角色 "${name}" 已成功更新！`);
                    }
                } else {
                    const timeString = new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });
                    const newCharacter = {
                        id: Date.now(),
                        name: name,
                        gender: characterSettingsForm.gender.value,
                        birthday: characterSettingsForm.birthday.value,
                        age: characterSettingsForm.age.value,
                        settings: characterSettingsForm.settings.value,
                        signature: '',
                        avatar: newCharacterAvatarData || 'https://i.imgur.com/Jz9v5aB.png',
                        creationTime: timeString
                    };
                    window.appData.characters.push(newCharacter);

                    const initialWelcomeMessage = {
                        id: Date.now() + 1,
                        type: 'received',
                        content: '我们已经是好友了，现在开始聊天吧！',
                        timestamp: new Date().toISOString(),
                        avatar: newCharacter.avatar
                    };
                    window.chatManager.allChats[newCharacter.id] = [initialWelcomeMessage];
                    await window.chatManager.saveChatHistory(); // [DB] 添加 await
                    alert(`角色 "${name}" 已成功创建！`);
                }

                await saveData(); // [DB] 添加 await
                renderChatList();
                renderContactList();
                characterSettingsPage.classList.remove('active');
                delete characterSettingsPage.dataset.editingId;
            });
        }

        if (backBtn) {
            backBtn.addEventListener('click', () => {
                characterSettingsPage.classList.remove('active');
                delete characterSettingsPage.dataset.editingId;
            });
        }

        if (floatingChatBtn) {
            floatingChatBtn.addEventListener('click', () => {
                if (floatingChatBtn.disabled) return;
                const currentlyEditingCharacterId = characterSettingsPage.dataset.editingId;
                if (currentlyEditingCharacterId) {
                    const character = window.appData.characters.find(c => c.id == currentlyEditingCharacterId);
                    const userProfile = window.getActiveUserProfile();
                    if (character && userProfile) {
                        window.chatManager.openChat(currentlyEditingCharacterId, character, userProfile);
                    } else {
                        alert('无法找到角色信息，请重新编辑角色设置');
                    }
                } else {
                    alert('请先保存角色后再开始聊天');
                }
            });
        }
    }

    function setupCharacterHomepagePage() {
        if (!characterHomepagePage) return;
        if (charHomepageAvatarPreview) charHomepageAvatarPreview.addEventListener('click', () => charHomepageAvatarInput.click());
        if (charHomepageAvatarInput) {
            charHomepageAvatarInput.addEventListener('change', (event) => {
                const file = event.target.files[0];
                if (file) {
                    currentCropContext = { target: 'character', previewElement: charHomepageAvatarPreview };
                    const reader = new FileReader();
                    reader.onload = (e) => {
                        openModal(cropperModal);
                        imageToCrop.src = e.target.result;
                        if (cropper) cropper.destroy();
                        cropper = new Cropper(imageToCrop, {
                            aspectRatio: 1, viewMode: 1, dragMode: 'move', background: false, autoCropArea: 0.8,
                        });
                    };
                    reader.readAsDataURL(file);
                }
            });
        }

        if (characterHomepageSaveBtn) {
            characterHomepageSaveBtn.addEventListener('click', async () => { // [DB] 添加 async
                const name = characterHomepageForm.name.value.trim();
                if (!name) return alert('角色姓名不能为空！');

                const currentlyEditingCharacterId = characterHomepagePage.dataset.editingId;
                if (currentlyEditingCharacterId) {
                    const characterToUpdate = window.appData.characters.find(c => c.id == currentlyEditingCharacterId);
                    if (characterToUpdate) {
                        characterToUpdate.name = name;
                        characterToUpdate.gender = characterHomepageForm.gender.value;
                        characterToUpdate.birthday = characterHomepageForm.birthday.value;
                        characterToUpdate.age = characterHomepageForm.age.value;
                        characterToUpdate.settings = characterHomepageForm.settings.value;
                        if (newCharacterAvatarData) {
                            characterToUpdate.avatar = newCharacterAvatarData;
                        }
                        alert(`角色主页信息已成功更新！`);
                    }
                }
                await saveData(); // [DB] 添加 await
                renderChatList();
                renderContactList();
                characterHomepagePage.classList.remove('active');
                delete characterHomepagePage.dataset.editingId;
            });
        }

        if (characterHomepageBackBtn) {
            characterHomepageBackBtn.addEventListener('click', () => {
                characterHomepagePage.classList.remove('active');
                delete characterHomepagePage.dataset.editingId;
            });
        }
    }

    function setupCropperModal() {
        if (!cropperModal) return;
        confirmCropBtn.addEventListener('click', () => {
            if (!cropper || !currentCropContext) return;
            const canvas = cropper.getCroppedCanvas({
                width: 256, height: 256, imageSmoothingQuality: 'high',
            });
            const croppedImageData = canvas.toDataURL('image/png');
            
            if (currentCropContext.target === 'character') {
                newCharacterAvatarData = croppedImageData;
            } else if (currentCropContext.target === 'user') {
                newUserAvatarData = croppedImageData;
            }
            
            if (currentCropContext.previewElement) {
                currentCropContext.previewElement.src = croppedImageData;
            } else if (currentCropContext.target === 'user') {
                updateUserAvatars(croppedImageData);
            }
            
            cropper.destroy();
            cropper = null;
            currentCropContext = null;
            closeModal();
            if (charAvatarInput) charAvatarInput.value = null;
            if (userAvatarInput) userAvatarInput.value = null;
            if (charHomepageAvatarInput) charHomepageAvatarInput.value = null;
        });
        cancelCropBtn.addEventListener('click', () => {
            if (cropper) cropper.destroy();
            cropper = null;
            currentCropContext = null;
            closeModal();
            if (charAvatarInput) charAvatarInput.value = null;
            if (userAvatarInput) userAvatarInput.value = null;
            if (charHomepageAvatarInput) charHomepageAvatarInput.value = null;
        });
    }

    function setupDataManagement() {
        const exportBtn = document.getElementById('btn-export-data');
        const importBtn = document.getElementById('btn-import-data');
        const importInput = document.getElementById('import-file-input');
        
        if (exportBtn) {
            exportBtn.addEventListener('click', async () => { // [DB] 添加 async
                await saveData(); // [DB] 添加 await
                const jsonString = JSON.stringify(window.appData, null, 2);
                const blob = new Blob([jsonString], { type: 'application/json' });
                const link = document.createElement('a');
                link.href = URL.createObjectURL(blob);
                link.download = `felotus-data-${Date.now()}.json`;
                link.click();
                URL.revokeObjectURL(link.href);
                link.remove();
                alert('数据已成功导出！');
            });
        }
        
        if (importBtn) importBtn.addEventListener('click', () => importInput.click());
        
        if (importInput) {
            importInput.addEventListener('change', (event) => {
                const file = event.target.files[0];
                if (!file) return;
                const reader = new FileReader();
                reader.onload = async (e) => { // [DB] 添加 async
                    try {
                        const importedData = JSON.parse(e.target.result);
                        window.appData = Object.assign({}, initialData, importedData);
                        await saveData(); // [DB] 添加 await
                        await loadData(); // [DB] 添加 await
                        alert('数据导入成功！');
                    } catch (error) {
                        alert('导入失败，请确保上传的是正确的 JSON 数据文件。');
                    } finally {
                        event.target.value = null;
                    }
                };
                reader.readAsText(file);
            });
        }
        
        if(btnClearData) {
            btnClearData.addEventListener('click', () => {
                openModal(clearDataModal);
            });
        }
        
        if(clearDataConfirmInput) {
            clearDataConfirmInput.addEventListener('input', () => {
                confirmClearDataBtn.disabled = clearDataConfirmInput.value.trim() !== 'delete';
            });
        }
        
        if(confirmClearDataBtn) {
            confirmClearDataBtn.addEventListener('click', async () => { // [DB] 添加 async
                if(confirmClearDataBtn.disabled) return;
                await localDB.removeItem(STORAGE_KEY); // [DB] 使用 localDB
                await localDB.removeItem('aiChatApiSettings_v2'); // [DB] 使用 localDB
                await localDB.removeItem('felotus_chat_history'); // [DB] 使用 localDB
                alert('本地数据已成功清除！应用将重新加载。');
                location.reload();
            });
        }
    }
    
    function setupApiSettingsPage() { 
        if (!apiSettingsPage) return; 
        const API_SETTINGS_KEY = 'aiChatApiSettings_v2'; 
        const GEMINI_API_URL = 'https://generativelanguage.googleapis.com/v1beta';
        const defaultModels = { openai: {}, gemini: {} }; 
        let apiSettings = {}; 
        
        // [DB] 升级 get/set 函数
        const getSettings = async () => await localDB.getItem(API_SETTINGS_KEY); 
        const saveSettings = async () => { 
            await localDB.setItem(API_SETTINGS_KEY, apiSettings); 
            document.dispatchEvent(new CustomEvent('apiSettingsUpdated')); 
        };

        const updateDeleteButtonVisibility = () => {
            if (btnDeleteConfig) {
                const canDelete = apiSettings.configurations.length > 2;
                btnDeleteConfig.style.display = canDelete ? 'inline-block' : 'none';
            }
        };
        
        const populateConfigSelector = () => { 
            if (!apiConfigSelect) return;
            apiConfigSelect.innerHTML = ''; 
            apiSettings.configurations.forEach(config => { 
                const option = document.createElement('option'); 
                option.value = config.id; 
                option.textContent = config.name; 
                if (config.id == apiSettings.activeConfigurationId) { 
                    option.selected = true; 
                } 
                apiConfigSelect.appendChild(option); 
            }); 
            updateDeleteButtonVisibility();
        }; 
        
        const updateFormForApiType = (type) => { 
            if (apiUrlInput) {
                if (type === 'gemini') {
                    apiUrlInput.value = GEMINI_API_URL;
                    apiUrlInput.disabled = true;
                } else {
                    apiUrlInput.disabled = false;
                }
            }
        }; 
        
        const populateModels = (models, type) => { 
            const group = type === 'openai' ? openaiModelsGroup : geminiModelsGroup; 
            if (!group) return;
            group.innerHTML = ''; 
            if (models) {
                Object.keys(models).forEach(modelId => { 
                    const option = document.createElement('option'); 
                    option.value = modelId; 
                    option.textContent = type === 'gemini' ? models[modelId] : modelId; 
                    group.appendChild(option); 
                });
            }
        }; 
        
        const loadConfigurationDetails = (configId) => { 
            const config = apiSettings.configurations.find(c => c.id == configId); 
            if (!config) return; 
            if (apiTypeSelect) apiTypeSelect.value = config.type; 
            if (apiKeyInput) apiKeyInput.value = config.apiKey || ''; 

            updateFormForApiType(config.type); 
            if (config.type === 'openai' && apiUrlInput) {
                apiUrlInput.value = config.apiUrl || ''; 
            }
            
            populateModels(defaultModels[config.type], config.type); 
            if(config.model && modelSelect) { 
                const tempOption = document.createElement('option'); 
                tempOption.value = config.model; 
                tempOption.textContent = config.model; 
                const group = config.type === 'openai' ? openaiModelsGroup : geminiModelsGroup; 
                if (group && !group.querySelector(`option[value="${config.model}"]`)) { 
                    group.appendChild(tempOption); 
                } 
                modelSelect.value = config.model; 
            } 
        }; 
        
        const handleNewConfig = async () => { // [DB] 添加 async
            const name = prompt('请输入新配置的名称:', `我的配置 ${apiSettings.configurations.length + 1}`); 
            if (!name) return; 
            const newConfig = { id: Date.now(), name, type: 'openai', apiUrl: '', apiKey: '', model: '' }; 
            apiSettings.configurations.push(newConfig); 
            apiSettings.activeConfigurationId = newConfig.id; 
            await saveSettings(); // [DB] 添加 await
            populateConfigSelector(); 
            loadConfigurationDetails(newConfig.id); 
        }; 
        
        const handleDeleteConfig = () => { 
            if (apiSettings.configurations.length <= 2) {
                alert('默认配置无法删除！');
                updateDeleteButtonVisibility();
                return;
            }
            const configIdToDelete = apiConfigSelect ? apiConfigSelect.value : null;
            if (!configIdToDelete) return;
            const configToDelete = apiSettings.configurations.find(c => c.id == configIdToDelete); 
            showCustomConfirm({
                title: '删除配置',
                message: `确定要删除配置 "${configToDelete.name}" 吗？`,
                onConfirm: async () => { // [DB] 添加 async
                    apiSettings.configurations = apiSettings.configurations.filter(c => c.id != configIdToDelete); 
                    if (apiSettings.activeConfigurationId == configIdToDelete) { 
                        apiSettings.activeConfigurationId = apiSettings.configurations[0].id; 
                    } 
                    await saveSettings(); // [DB] 添加 await
                    populateConfigSelector(); 
                    loadConfigurationDetails(apiSettings.activeConfigurationId); 
                }
            });
        }; 
        
        const handleSaveConfig = async (e) => { // [DB] 添加 async
            e.preventDefault(); 
            const configId = apiConfigSelect ? apiConfigSelect.value : null;
            if (!configId) return;
            const configToSave = apiSettings.configurations.find(c => c.id == configId); 
            if (!configToSave) return; 
            
            configToSave.type = apiTypeSelect.value; 
            configToSave.apiUrl = (configToSave.type === 'gemini') ? GEMINI_API_URL : apiUrlInput.value.trim(); 
            if (apiKeyInput) configToSave.apiKey = apiKeyInput.value.trim(); 
            if (modelSelect) configToSave.model = modelSelect.value; 
            await saveSettings(); // [DB] 添加 await
            alert(`配置 "${configToSave.name}" 已保存！`); 
        }; 
        
        const fetchModels = async () => { 
            const apiKey = apiKeyInput ? apiKeyInput.value.trim() : '';
            const apiType = apiTypeSelect ? apiTypeSelect.value : 'openai';
            const baseUrl = apiUrlInput ? apiUrlInput.value.trim() : '';

            if (!fetchModelsButtonNew) return;
            fetchModelsButtonNew.textContent = '正在拉取...'; 
            fetchModelsButtonNew.disabled = true; 
            
            try { 
                let fetchedModels; 
                if (apiType === 'openai') { 
                    if (!baseUrl || !apiKey) throw new Error('请先填写 API 地址和密钥！'); 
                    const response = await fetch(`${baseUrl}/v1/models`, { headers: { 'Authorization': `Bearer ${apiKey}` } }); 
                    if (!response.ok) throw new Error(`HTTP Error: ${response.status}`); 
                    const data = await response.json(); 
                    fetchedModels = data.data.reduce((acc, model) => ({ ...acc, [model.id]: model.id }), {}); 
                } else {
                    if (!apiKey) throw new Error('请先填写 Gemini API Key！'); 
                    const response = await fetch(`${baseUrl}/models?key=${apiKey}`); 
                    if (!response.ok) throw new Error(`HTTP Error: ${response.status}`); 
                    const data = await response.json(); 
                    fetchedModels = data.models
                        .filter(m => m.supportedGenerationMethods.includes('generateContent'))
                        .reduce((acc, model) => ({ ...acc, [model.name]: model.displayName }), {});
                } 
                defaultModels[apiType] = fetchedModels; 
                populateModels(fetchedModels, apiType); 
                alert('模型列表拉取成功！'); 
            } catch (error) { 
                const errorMsg = `模型列表拉取失败！\n\n${error.message}\n\n如果使用Gemini，可能是以下配置问题，请检查：\n1. API Key是否解除了"应用限制"。\n2. 项目是否启用了"Vertex AI API"。\n3. 项目是否已关联结算账号。`;
                alert(errorMsg); 
                populateModels(defaultModels[apiType], apiType); 
            } finally { 
                fetchModelsButtonNew.textContent = '拉取模型'; 
                fetchModelsButtonNew.disabled = false; 
            } 
        }; 
        
        // [DB] 初始化逻辑改为异步
        const initializeApiSettings = async () => {
            apiSettings = await getSettings(); 
            if (!apiSettings || !apiSettings.configurations || apiSettings.configurations.length === 0) { 
                if (typeof API_PRESETS !== 'undefined' && API_PRESETS.length > 0) {
                    apiSettings = { configurations: JSON.parse(JSON.stringify(API_PRESETS)), activeConfigurationId: API_PRESETS[0].id };
                } else {
                    const defaultConfigId = Date.now(); 
                    apiSettings = { configurations: [{ id: defaultConfigId, name: '默认配置', type: 'openai', apiUrl: '', apiKey: '', model: '' }], activeConfigurationId: defaultConfigId }; 
                }
                await saveSettings(); 
            } 
            
            populateConfigSelector(); 
            loadConfigurationDetails(apiSettings.activeConfigurationId); 
        };
        
        initializeApiSettings();
        
        if (apiConfigSelect) apiConfigSelect.addEventListener('change', async (e) => { // [DB] 添加 async
            apiSettings.activeConfigurationId = e.target.value; 
            await saveSettings(); // [DB] 添加 await
            loadConfigurationDetails(e.target.value); 
        });
        if (apiTypeSelect) apiTypeSelect.addEventListener('change', (e) => { 
            const newType = e.target.value; 
            updateFormForApiType(newType); 
            if (newType === 'openai') { 
                const currentConfig = apiSettings.configurations.find(c => c.id == (apiConfigSelect ? apiConfigSelect.value : null)); 
                if (apiUrlInput) apiUrlInput.value = currentConfig?.apiUrl || ''; 
            } 
            populateModels(defaultModels[newType], newType); 
        });
        if (btnNewConfig) btnNewConfig.addEventListener('click', handleNewConfig); 
        if (btnDeleteConfig) btnDeleteConfig.addEventListener('click', handleDeleteConfig); 
        if (apiSettingsFormEl) apiSettingsFormEl.addEventListener('submit', handleSaveConfig); 
        if (btnSaveConfig) btnSaveConfig.addEventListener('click', () => apiSettingsFormEl && apiSettingsFormEl.requestSubmit());
        if (fetchModelsButtonNew) fetchModelsButtonNew.addEventListener('click', fetchModels);
        if (apiKeyInput) {
            apiKeyInput.addEventListener('focus', () => { apiKeyInput.type = 'text'; }); 
            apiKeyInput.addEventListener('blur', () => { apiKeyInput.type = 'password'; });
        }
    }

    function setupFullscreenEditor() {
        if (!fullscreenEditorPage || !fullscreenEditorTextarea || !fullscreenEditorBackBtn) return;

        document.body.addEventListener('click', (e) => {
            if (e.target.classList.contains('fa-expand')) {
                const card = e.target.closest('.settings-card');
                if (!card) return;
                const targetTextarea = card.querySelector('textarea');
                if (!targetTextarea) return;

                currentEditingTextarea = targetTextarea;
                fullscreenEditorTextarea.value = currentEditingTextarea.value;
                fullscreenEditorPage.classList.add('active');
                fullscreenEditorTextarea.focus();
            }
        });

        fullscreenEditorBackBtn.addEventListener('click', () => {
            if (currentEditingTextarea) {
                currentEditingTextarea.value = fullscreenEditorTextarea.value;
            }
            fullscreenEditorPage.classList.remove('active');
            currentEditingTextarea = null;
            fullscreenEditorTextarea.value = '';
        });
    }

    // ===================================================================
    // ==================== 5. INITIALIZATION & EVENTS ===================
    // ===================================================================
    
    window.chatManager.init();
    await loadData(); // [DB] 添加 await
    await window.chatManager.loadChatHistory();

    // ▼▼▼ 在这里添加下面这行代码 ▼▼▼
    renderChatList(); // <-- 把渲染函数放在这里！
    // ▲▲▲ 修改结束 ▲▲▲
    
    if(addUserProfileBtn) {
        addUserProfileBtn.addEventListener('click', async () => { // [DB] 添加 async
            const newName = prompt('请输入新设定的名称', `我的设定 ${window.appData.userProfiles.length + 1}`);
            if (!newName || newName.trim() === '') return;

            const newProfile = {
                id: `profile_${Date.now()}`, name: newName.trim(), isDefault: false, avatar: 'https://i.imgur.com/uG2g8xX.png', gender: '女', birthday: '', age: '', settings: '', isGlobal: true, boundCharacterId: null
            };

            window.appData.userProfiles.push(newProfile);
            window.appData.activeUserProfileId = newProfile.id;
            await saveData(); // [DB] 添加 await
            loadUserProfileDetails();
            renderUserProfileTags();
        });
    }

    if(userSettingsDeleteBtn) {
        userSettingsDeleteBtn.addEventListener('click', () => {
            const profile = getActiveUserProfile();
            if (!profile || profile.isDefault) return;
            
            showCustomConfirm({
                title: '删除用户设定',
                message: `确定要删除设定 "${profile.name}" 吗？此操作不可撤销。`,
                onConfirm: async () => { // [DB] 添加 async
                    window.appData.userProfiles = window.appData.userProfiles.filter(p => p.id !== profile.id);
                    window.appData.activeUserProfileId = 'default';
                    await saveData(); // [DB] 添加 await
                    loadUserProfileDetails();
                    renderUserProfileTags();
                }
            });
        });
    }

    if(userSettingsSaveBtn) {
        userSettingsSaveBtn.addEventListener('click', () => {
            saveActiveUserProfileDetails();
            alert('设置已保存！');
        });
    }

    navButtons.forEach(button => { 
        button.addEventListener('click', () => { 
            const targetId = button.dataset.target; 
            navButtons.forEach(btn => btn.classList.remove('active')); 
            pages.forEach(page => page.classList.remove('active')); 
            button.classList.add('active'); 
            const targetPage = document.getElementById(targetId);
            if (targetPage) targetPage.classList.add('active'); 
        }); 
    });

    if (chatInterfaceBackBtn) {
        chatInterfaceBackBtn.addEventListener('click', () => {
            if (chatInterfacePage) {
                chatInterfacePage.classList.remove('active');
            }
        });
    }
    
    openSidebarTriggers.forEach(trigger => trigger.addEventListener('click', () => appContainer.classList.add('sidebar-open')));
    if (closeSidebarBtn) closeSidebarBtn.addEventListener('click', () => appContainer.classList.remove('sidebar-open'));
    if (sidebarOverlay) sidebarOverlay.addEventListener('click', () => appContainer.classList.remove('sidebar-open'));
    
    if(contactTabs) {
        contactTabs.forEach(tab => { 
            tab.addEventListener('click', () => { 
                const targetId = tab.dataset.target; 
                contactTabs.forEach(t => t.classList.remove('active')); 
                tabContents.forEach(c => c.classList.remove('active')); 
                tab.classList.add('active'); 
                const targetContent = document.getElementById(targetId);
                if (targetContent) targetContent.classList.add('active'); 
            }); 
        });
    }
    
    if(contactGroupsContainer) { 
        contactGroupsContainer.addEventListener('click', (e) => { 
            const header = e.target.closest('.group-header'); 
            if (header && header.parentElement.querySelector('.contact-list')) { 
                header.closest('.group-item').classList.toggle('open'); 
            } 
        }); 
    }
    
    if(openWeatherModalBtn) openWeatherModalBtn.addEventListener('click', () => openModal(weatherModal));
    if(openLocationModalBtn) openLocationModalBtn.addEventListener('click', () => openModal(locationModal));
    if(headerStatusTrigger) headerStatusTrigger.addEventListener('click', () => openModal(statusModal));
    if(closeButtons) closeButtons.forEach(btn => btn.addEventListener('click', closeModal));
    if(modalContainer) modalContainer.addEventListener('click', (e) => { if (e.target === modalContainer) closeModal(); });
    if(addLocationBtn) addLocationBtn.addEventListener('click', async () => { // [DB] 添加 async
        window.appData.locations.push({ id: Date.now(), name: '', address: '', selected: false }); 
        await saveData(); // [DB] 添加 await
        renderLocationCards(); 
    });
    
    if (headerPlusBtn && headerPopoverMenu) { 
        headerPlusBtn.addEventListener('click', (e) => { 
            e.stopPropagation(); 
            headerPopoverMenu.classList.toggle('visible'); 
        }); 
        document.addEventListener('click', (e) => { 
            if (!headerPopoverMenu.contains(e.target) && !headerPlusBtn.contains(e.target)) { 
                headerPopoverMenu.classList.remove('visible'); 
            } 
        }); 
    }
    
    setupPageTransition(sidebarProfileLink, userSettingsPage, () => appContainer.classList.add('sidebar-open'));
    setupPageTransition(sidebarDataLink, dataManagementPage, () => appContainer.classList.add('sidebar-open'));
    setupPageTransition(sidebarApiLink, apiSettingsPage, () => appContainer.classList.add('sidebar-open'));
    setupPageTransition(sidebarInjectLink, injectPage, () => appContainer.classList.add('sidebar-open'));
    setupPageTransition(sidebarFavoritesLink, favoritesPage, () => appContainer.classList.add('sidebar-open'));
    setupPageTransition(sidebarBeautifyLink, beautifyPage, () => appContainer.classList.add('sidebar-open'));
    setupPageTransition(sidebarWalletLink, walletPage, () => appContainer.classList.add('sidebar-open'));
    setupPageTransition(sidebarSpecialLink, specialPage, () => appContainer.classList.add('sidebar-open'));

    if (actionGrids) {
        actionGrids.forEach(grid => {
            grid.addEventListener('click', (e) => {
                const actionItem = e.target.closest('.action-item');
                if (actionItem) {
                    alert('该功能待开发…');
                }
            });
        });
    }

    if (chatListContainer) {
        let startX = 0;
        let currentX = 0;
        let isSwiping = false;
        let swipedItem = null;
        let swipedItemElement = null;

        const closeSwipedItem = () => {
            if (swipedItemElement) {
                swipedItemElement.classList.remove('swiped');
                swipedItem = null;
                swipedItemElement = null;
            }
        };

        chatListContainer.addEventListener('touchstart', (e) => {
            const targetItem = e.target.closest('.chat-item');
            if (!targetItem) return;

            if (swipedItemElement && swipedItemElement !== targetItem) {
                closeSwipedItem();
            }

            startX = e.touches[0].clientX;
            currentX = startX;
            isSwiping = true;
            swipedItem = targetItem.closest('.chat-item-swipe-container');
        }, { passive: true });

        chatListContainer.addEventListener('touchmove', (e) => {
            if (!isSwiping || !swipedItem) return;

            currentX = e.touches[0].clientX;
            let diffX = currentX - startX;

            if (diffX > 0) diffX = 0;
            if (diffX < -170) diffX = -170; 

            const itemContent = swipedItem.querySelector('.chat-item');
            if (itemContent) {
                itemContent.style.transition = 'none';
                itemContent.style.transform = `translateX(${diffX}px)`;
            }
        }, { passive: true });

        chatListContainer.addEventListener('touchend', (e) => {
            if (!isSwiping || !swipedItem) return;
            isSwiping = false;

            const itemContent = swipedItem.querySelector('.chat-item');
            if (!itemContent) return;

            itemContent.style.transition = 'transform 0.3s ease';
            const diffX = currentX - startX;

            if (diffX < -80) {
                itemContent.classList.add('swiped');
                swipedItemElement = itemContent;
            } else {
                itemContent.classList.remove('swiped');
                swipedItem = null;
            }
        });

        chatListContainer.addEventListener('click', (e) => {
            const target = e.target;
            const container = target.closest('.chat-item-swipe-container');
            if (!container) {
                closeSwipedItem();
                return;
            }
            
            const charId = container.dataset.charId;

            if (target.classList.contains('delete')) {
                e.stopPropagation();
                window.chatManager.deleteChatConversation(charId);
                closeSwipedItem();
                return;
            }

            if (target.classList.contains('pin')) {
                e.stopPropagation();
                alert('置顶功能待开发...');
                closeSwipedItem();
                return;
            }

            if (swipedItemElement && swipedItemElement.contains(target)) {
                 if (swipedItemElement.classList.contains('swiped')) {
                    e.stopPropagation();
                    closeSwipedItem();
                    return;
                }
            }
        });
    }

    const btnCreateCharacter = document.getElementById('btn-create-character');
    if (btnCreateCharacter) {
        btnCreateCharacter.addEventListener('click', () => {
            if (headerPopoverMenu) headerPopoverMenu.classList.remove('visible');
            openCharacterEditor();
        });
    }

    if (defaultGroupContactsContainer) {
        defaultGroupContactsContainer.addEventListener('click', (e) => {
            const clickedItem = e.target.closest('.chat-item[data-char-id]');
            if (clickedItem) {
                const charId = clickedItem.dataset.charId;
                openCharacterEditor(charId);
            }
        });
    }

    if (editCharacterHomepageBtn) {
        editCharacterHomepageBtn.addEventListener('click', () => {
            const charId = window.chatManager.currentCharacterId;
            if (charId) {
                openCharacterHomepage(charId);
            }
        });
    }

    // ===================================================================
    // ==================== 6. INJECTION SETTINGS LOGIC ==================
    // ===================================================================
    function setupInjectionSettingsPage() {
        if (!injectPage) return;

        const toggleInjectLock = document.getElementById('toggle-inject-lock');
        const injectSettingsCard = injectPage.querySelector('.inject-settings-card');

        const setInjectLockState = (locked) => {
            if (!injectSettingsCard || !toggleInjectLock) return;
            if (locked) {
                injectSettingsCard.classList.add('locked');
                toggleInjectLock.classList.remove('fa-lock-open');
                toggleInjectLock.classList.add('fa-lock');
            } else {
                injectSettingsCard.classList.remove('locked');
                toggleInjectLock.classList.remove('fa-lock');
                toggleInjectLock.classList.add('fa-lock-open');
            }
        };

        if (toggleInjectLock) {
            toggleInjectLock.addEventListener('click', () => {
                const isCurrentlyLocked = injectSettingsCard.classList.contains('locked');
                setInjectLockState(!isCurrentlyLocked);
            });
        }

        const updatePromptDeleteButtonVisibility = () => {
            if (btnDeletePrompt) {
                const canDelete = window.appData.prompts.length > 2;
                btnDeletePrompt.style.display = canDelete ? 'inline-block' : 'none';
            }
        };

        if (!window.appData.prompts || window.appData.prompts.length === 0) {
            window.appData.prompts = JSON.parse(JSON.stringify(initialData.prompts));
            window.appData.activePromptId = window.appData.prompts[0].id;
            saveData();
        }

        const populatePromptSelector = () => {
            if (!promptSelect) return;
            promptSelect.innerHTML = '';
            window.appData.prompts.forEach(prompt => {
                const option = document.createElement('option');
                option.value = prompt.id;
                option.textContent = prompt.name;
                if (prompt.id == window.appData.activePromptId) {
                    option.selected = true;
                }
                promptSelect.appendChild(option);
            });
            updatePromptDeleteButtonVisibility();
        };

        const loadPromptDetails = (promptId) => {
            const prompt = window.appData.prompts.find(p => p.id == promptId);
            if (!prompt) return;
            const settings = prompt.settings;

            const updateControl = (slider, input, value, isFloat = false) => {
                if (slider && input) {
                    slider.value = value;
                    input.value = isFloat ? parseFloat(value).toFixed(2) : Math.round(value);
                    updateSliderTrack(slider);
                }
            };
            
            updateControl(injectMaxContextSlider, injectMaxContextValue, settings.maxContext);
            updateControl(injectMaxResponseSlider, injectMaxResponseValue, settings.maxResponse);
            updateControl(injectTempSlider, injectTempValue, settings.temperature, true);
            updateControl(injectTopPSlider, injectTopPValue, settings.topP, true);

            if (injectAbilitySelect) injectAbilitySelect.value = settings.ability;
            if (injectModeSelect) injectModeSelect.value = settings.mode;
        };

        const saveActivePrompt = async () => { // [DB] 添加 async
            const activePrompt = window.appData.prompts.find(p => p.id == window.appData.activePromptId);
            if (!activePrompt) return;
            
            activePrompt.settings = {
                maxContext: parseInt(injectMaxContextValue.value, 10),
                maxResponse: parseInt(injectMaxResponseValue.value, 10),
                temperature: parseFloat(injectTempValue.value),
                topP: parseFloat(injectTopPValue.value),
                ability: injectAbilitySelect.value,
                mode: injectModeSelect.value
            };
            await saveData(); // [DB] 添加 await
            alert(`提示词 "${activePrompt.name}" 已保存！`);
        };

        const handleNewPrompt = async () => { // [DB] 添加 async
            const name = prompt('请输入新提示词的名称:', `我的提示词 ${window.appData.prompts.length + 1}`);
            if (!name || name.trim() === '') return;
            const newPrompt = {
                id: `prompt_${Date.now()}`,
                name: name.trim(),
                settings: { ...initialData.injectionSettings }
            };
            window.appData.prompts.push(newPrompt);
            window.appData.activePromptId = newPrompt.id;
            await saveData(); // [DB] 添加 await
            populatePromptSelector();
            loadPromptDetails(newPrompt.id);
        };
        
        const handleDeletePrompt = () => {
            if (window.appData.prompts.length <= 2) {
                alert('默认提示词无法删除！');
                updatePromptDeleteButtonVisibility();
                return;
            }
            const promptToDelete = window.appData.prompts.find(p => p.id == window.appData.activePromptId);
            showCustomConfirm({
                title: '删除提示词',
                message: `确定要删除提示词 "${promptToDelete.name}" 吗？`,
                onConfirm: async () => { // [DB] 添加 async
                    window.appData.prompts = window.appData.prompts.filter(p => p.id != window.appData.activePromptId);
                    window.appData.activePromptId = window.appData.prompts[0].id;
                    await saveData(); // [DB] 添加 await
                    populatePromptSelector();
                    loadPromptDetails(window.appData.activePromptId);
                    setInjectLockState(true); 
                }
            });
        };

        const setupUIInteractions = () => {
            const linkSliderAndInput = (slider, input, isFloat = false) => {
                if (!slider || !input) return;
                const updateFromSlider = () => {
                    input.value = isFloat ? parseFloat(slider.value).toFixed(2) : Math.round(slider.value);
                    updateSliderTrack(slider);
                };
                const updateFromInput = () => {
                    const min = parseFloat(slider.min);
                    const max = parseFloat(slider.max);
                    let value = isFloat ? parseFloat(input.value) : parseInt(input.value, 10);
                    if (isNaN(value)) value = min;
                    slider.value = Math.max(min, Math.min(value, max));
                    input.value = isFloat ? parseFloat(slider.value).toFixed(2) : Math.round(slider.value);
                    updateSliderTrack(slider);
                };
                slider.addEventListener('input', updateFromSlider);
                input.addEventListener('change', updateFromInput);
            };
            linkSliderAndInput(injectMaxContextSlider, injectMaxContextValue);
            linkSliderAndInput(injectMaxResponseSlider, injectMaxResponseValue);
            linkSliderAndInput(injectTempSlider, injectTempValue, true);
            linkSliderAndInput(injectTopPSlider, injectTopPValue, true);
        };

        if (promptSelect) {
            promptSelect.addEventListener('change', async (e) => { // [DB] 添加 async
                window.appData.activePromptId = e.target.value;
                await saveData(); // [DB] 添加 await
                loadPromptDetails(e.target.value);
            });
        }
        if (btnNewPromptIcon) btnNewPromptIcon.addEventListener('click', handleNewPrompt);
        if (btnDeletePrompt) btnDeletePrompt.addEventListener('click', handleDeletePrompt);
        if (btnSavePrompt) btnSavePrompt.addEventListener('click', saveActivePrompt);
        
        populatePromptSelector();
        loadPromptDetails(window.appData.activePromptId);
        setupUIInteractions();
        setInjectLockState(true);
    }

    function updateSliderTrack(slider) {
        if (!slider) return;
        const min = parseFloat(slider.min) || 0;
        const max = parseFloat(slider.max) || 100;
        const val = parseFloat(slider.value) || 0;
        const clampedVal = Math.max(min, Math.min(val, max));
        const percentage = ((clampedVal - min) * 100) / (max - min);
        slider.style.background = `linear-gradient(to right, var(--primary-blue) ${percentage}%, #ddd ${percentage}%)`;
    }

    setupUserSettingsAvatarUpload();
    setupCharacterSettingsPage();
    setupCropperModal();
    setupDataManagement();
    setupApiSettingsPage();
    setupInjectionSettingsPage();
    setupFullscreenEditor();
    setupCharacterHomepagePage();

    window.renderEmojiManagementGrid = function() {
        const gridContainer = document.getElementById('emoji-management-grid-container');
        const emojiUploadInput = document.getElementById('emoji-upload-input');
        const webEmojiModal = document.getElementById('web-emoji-modal');

        if (!gridContainer) return;
        gridContainer.innerHTML = '';

        const grid = document.createElement('div');
        grid.className = 'emoji-management-grid';
        
        if (isEmojiSelectionMode) {
            grid.classList.add('selection-mode');
        }

        const uploadCell = document.createElement('div');
        uploadCell.className = 'emoji-item special-function';
        uploadCell.innerHTML = '<i class="fa-solid fa-images"></i>';
        uploadCell.addEventListener('click', () => {
            if (!isEmojiSelectionMode && emojiUploadInput) emojiUploadInput.click();
        });
        grid.appendChild(uploadCell);

        const webCell = document.createElement('div');
        webCell.className = 'emoji-item special-function';
        webCell.innerHTML = '<i class="fa-solid fa-globe"></i>';
        webCell.addEventListener('click', () => {
            if (!isEmojiSelectionMode && webEmojiModal) openModal(webEmojiModal);
        });
        grid.appendChild(webCell);

        window.appData.emojis.forEach(emoji => {
            const emojiCell = document.createElement('div');
            emojiCell.className = 'emoji-item';
            
            const img = document.createElement('img');
            img.alt = emoji.name;
            img.onload = () => { emojiCell.style.border = ''; };
            img.onerror = () => { emojiCell.style.border = '1px solid red'; };
            img.referrerPolicy = 'no-referrer';
            img.src = emoji.data;
            emojiCell.appendChild(img);
            
            const checkbox = document.createElement('div');
            checkbox.className = 'emoji-select-checkbox';
            checkbox.innerHTML = '<i class="fa-solid fa-check"></i>';
            if (selectedEmojiIds.includes(emoji.id)) {
                checkbox.classList.add('selected');
            }
            emojiCell.appendChild(checkbox);

            const deleteBtn = document.createElement('button');
            deleteBtn.className = 'emoji-delete-btn';
            deleteBtn.innerHTML = '<i class="fa-solid fa-times"></i>';
            deleteBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                if (!isEmojiSelectionMode) {
                    showCustomConfirm({
                        title: '删除表情',
                        message: `确定要删除表情 “${emoji.name}” 吗？`,
                        onConfirm: async () => { // [DB] 添加 async
                            window.appData.emojis = window.appData.emojis.filter(e => e.id !== emoji.id);
                            await saveData(); // [DB] 添加 await
                            renderEmojiManagementGrid();
                        }
                    });
                }
            });
            emojiCell.appendChild(deleteBtn);

            emojiCell.addEventListener('click', () => {
                if (!isEmojiSelectionMode) return;

                const isSelected = checkbox.classList.toggle('selected');
                
                if (isSelected) {
                    selectedEmojiIds.push(emoji.id);
                } else {
                    selectedEmojiIds = selectedEmojiIds.filter(id => id !== emoji.id);
                }
                
                const floatingDeleteBtn = document.getElementById('floating-emoji-delete-btn');
                if (floatingDeleteBtn) {
                     if (selectedEmojiIds.length > 0) {
                        floatingDeleteBtn.disabled = false;
                        floatingDeleteBtn.textContent = `删除 (${selectedEmojiIds.length})`;
                    } else {
                        floatingDeleteBtn.disabled = true;
                        floatingDeleteBtn.textContent = '删除';
                    }
                }
            });
            
            grid.appendChild(emojiCell);
        });

        gridContainer.appendChild(grid);
    };

    function setupEmojiManagement() {
        const emojiManagementPage = document.getElementById('page-emoji-management');
        const gridContainer = document.getElementById('emoji-management-grid-container');
        const emojiUploadInput = document.getElementById('emoji-upload-input');
        const emojiManagementBackBtn = document.getElementById('emoji-management-back-btn');
        const selectBtn = document.getElementById('emoji-select-btn');
        const floatingDeleteContainer = document.getElementById('floating-emoji-delete-container');
        const floatingDeleteBtn = document.getElementById('floating-emoji-delete-btn');

        const enterSelectionMode = () => {
            const grid = gridContainer.querySelector('.emoji-management-grid');
            if (selectBtn) selectBtn.textContent = '取消';
            if (floatingDeleteContainer) floatingDeleteContainer.classList.add('visible');
            if (grid) grid.classList.add('selection-mode');
            if (floatingDeleteBtn) {
                if (selectedEmojiIds.length > 0) {
                    floatingDeleteBtn.disabled = false;
                    floatingDeleteBtn.textContent = `删除 (${selectedEmojiIds.length})`;
                } else {
                    floatingDeleteBtn.disabled = true;
                    floatingDeleteBtn.textContent = '删除';
                }
            }
        };

        const exitSelectionMode = () => {
            const grid = gridContainer.querySelector('.emoji-management-grid');
            if (selectBtn) selectBtn.textContent = '选择';
            if (floatingDeleteContainer) floatingDeleteContainer.classList.remove('visible');
            if (grid) grid.classList.remove('selection-mode');
            
            selectedEmojiIds = [];
            renderEmojiManagementGrid();
        };

        if (selectBtn) {
            selectBtn.addEventListener('click', () => {
                isEmojiSelectionMode = !isEmojiSelectionMode;
                if (isEmojiSelectionMode) {
                    enterSelectionMode();
                } else {
                    exitSelectionMode();
                }
            });
        }

        if (floatingDeleteBtn) {
            floatingDeleteBtn.addEventListener('click', () => {
                if (selectedEmojiIds.length === 0) return;
                showCustomConfirm({
                    title: '批量删除表情',
                    message: `确定要删除这 ${selectedEmojiIds.length} 个表情吗？`,
                    onConfirm: async () => { // [DB] 添加 async
                        window.appData.emojis = window.appData.emojis.filter(emoji => !selectedEmojiIds.includes(emoji.id));
                        await saveData(); // [DB] 添加 await
                        isEmojiSelectionMode = false;
                        exitSelectionMode();
                    }
                });
            });
        }

        function handleFiles(files) {
            for (const file of files) {
                if (!file.type.startsWith('image/')) continue;
                const reader = new FileReader();
                reader.onload = async (e) => { // [DB] 添加 async
                    const imageDataUrl = e.target.result;
                    const name = prompt('请输入表情包名称:', file.name.split('.').slice(0, -1).join('.'));
                    if (name === null) return;
                    const newEmoji = {
                        id: `emoji_${Date.now()}_${Math.random()}`,
                        name: name || '未命名表情',
                        data: imageDataUrl
                    };
                    window.appData.emojis.push(newEmoji);
                    await saveData(); // [DB] 添加 await
                    renderEmojiManagementGrid();
                };
                reader.readAsDataURL(file);
            }
        }

        if (emojiManagementBackBtn) {
            emojiManagementBackBtn.addEventListener('click', () => {
                if (isEmojiSelectionMode) {
                    isEmojiSelectionMode = false;
                    exitSelectionMode();
                }
                if (emojiManagementPage) emojiManagementPage.classList.remove('active');
            });
        }

        if (emojiUploadInput) {
            emojiUploadInput.addEventListener('change', (event) => {
                if (event.target.files.length > 0) handleFiles(event.target.files);
                event.target.value = '';
            });
        }
    }

    function loadScopeSettingsUI() {
        const profile = getActiveUserProfile();
        if (!profile || !toggleGlobalApply || !characterBindingContainer || !bindCharacterSelect) return;

        toggleGlobalApply.checked = profile.isGlobal;

        if (profile.isGlobal) {
            characterBindingContainer.classList.remove('visible');
        } else {
            characterBindingContainer.classList.add('visible');
        }

        bindCharacterSelect.innerHTML = '';
        if (window.appData.characters.length === 0) {
            const option = document.createElement('option');
            option.textContent = '暂无可选角色';
            option.disabled = true;
            bindCharacterSelect.appendChild(option);
        } else {
            const placeholder = document.createElement('option');
            placeholder.value = '';
            placeholder.textContent = '请选择一个角色';
            bindCharacterSelect.appendChild(placeholder);

            window.appData.characters.forEach(char => {
                const option = document.createElement('option');
                option.value = char.id;
                option.textContent = char.name;
                bindCharacterSelect.appendChild(option);
            });
        }
        
        bindCharacterSelect.value = profile.boundCharacterId || '';
    }

    if (toggleGlobalApply) {
        toggleGlobalApply.addEventListener('change', async () => { // [DB] 添加 async
            const profile = getActiveUserProfile();
            if (!profile) return;
            
            profile.isGlobal = toggleGlobalApply.checked;
            if (profile.isGlobal) {
                profile.boundCharacterId = null;
                characterBindingContainer.classList.remove('visible');
            } else {
                characterBindingContainer.classList.add('visible');
            }
            await saveData(); // [DB] 添加 await
        });
    }

    if (bindCharacterSelect) {
        bindCharacterSelect.addEventListener('change', async () => { // [DB] 添加 async
            const profile = getActiveUserProfile();
            if (!profile) return;

            profile.boundCharacterId = bindCharacterSelect.value;
            await saveData(); // [DB] 添加 await
        });
    }

    if (charChatSettingsBackBtn) {
        charChatSettingsBackBtn.addEventListener('click', () => {
            if (charChatSettingsPage) {
                charChatSettingsPage.classList.remove('active');
            }
        });
    }

    if (clearChatHistoryBtn) {
        clearChatHistoryBtn.addEventListener('click', (e) => {
            e.preventDefault();
            if (window.chatManager.currentCharacterId) {
                window.chatManager.clearCurrentChat();
            }
        });
    }

    if (exportChatHistoryBtn) {
        exportChatHistoryBtn.addEventListener('click', (e) => {
            e.preventDefault();
            if (window.chatManager.currentCharacterId) {
                window.chatManager.exportChatHistory();
            }
        });
    }

    if (confirmAddWebEmojiBtn) {
        confirmAddWebEmojiBtn.addEventListener('click', async () => { // [DB] 添加 async
            if (!webEmojiUrlInput) return;
            const inputText = webEmojiUrlInput.value.trim();

            if (!inputText) {
                alert('输入内容不能为空！');
                return;
            }

            const newEmojis = [];
            let errorCount = 0;

            const supportedPrefixes = ['https://i.postimg.cc/', 'https://files.catbox.moe/'];
            const supportedExtensions = ['.jpg', '.jpeg', '.png', '.gif', '.webp'];

            const lines = inputText.split('\n');

            lines.forEach(line => {
                const trimmedLine = line.trim();
                if (!trimmedLine) return;

                let url = null;
                let name = null;

                const hasSupportedPrefix = supportedPrefixes.some(prefix => trimmedLine.startsWith(prefix));

                if (hasSupportedPrefix) {
                    let lastIndex = -1;
                    let foundExtLength = 0;
                    
                    supportedExtensions.forEach(ext => {
                        const idx = trimmedLine.toLowerCase().lastIndexOf(ext);
                        if (idx > -1 && idx > lastIndex) {
                            lastIndex = idx;
                            foundExtLength = ext.length;
                        }
                    });

                    if (lastIndex > -1) {
                        url = trimmedLine.substring(0, lastIndex + foundExtLength);
                        name = trimmedLine.substring(lastIndex + foundExtLength).trim();
                    }
                }

                if (url && name) {
                    const newEmoji = {
                        id: `emoji_${Date.now()}_${Math.random()}`,
                        name: name,
                        data: url
                    };
                    newEmojis.push(newEmoji);
                } else {
                    errorCount++;
                    console.warn('格式错误的行，已忽略:', trimmedLine);
                }
            });

            if (newEmojis.length > 0) {
                window.appData.emojis.push(...newEmojis);
                await saveData(); // [DB] 添加 await

                if (typeof window.renderEmojiManagementGrid === 'function') {
                    window.renderEmojiManagementGrid();
                }
                if (window.chatManager && typeof window.chatManager.renderEmojiPanel === 'function') {
                    window.chatManager.renderEmojiPanel();
                }

                webEmojiUrlInput.value = '';
                closeModal();
                let successMessage = `成功添加了 ${newEmojis.length} 个表情！`;
                if (errorCount > 0) {
                    successMessage += `\n有 ${errorCount} 个条目格式错误或不受支持，已被忽略。`;
                }
                alert(successMessage);
            } else {
                alert('添加失败！请检查所有条目是否都遵循 "链接+名称" 的格式，并使用支持的链接前缀。');
            }
        });
    }

    setupEmojiManagement();
});
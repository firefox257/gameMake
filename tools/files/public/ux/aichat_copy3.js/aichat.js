// ./ux/aichat.js
const API_BASE_URL = "https://gen.pollinations.ai/v1";
const MODELS_URL = `${API_BASE_URL}/models`;
const CHAT_COMPLETIONS_URL = `${API_BASE_URL}/chat/completions`;
// Local Storage Keys
const LOCAL_STORAGE_API_KEY = 'aiChatAPIKey';
const LOCAL_STORAGE_MODELS_KEY = 'aiChatModels';
const LOCAL_STORAGE_SELECTED_MODEL_KEY = 'aiChatSelectedModel';
const LOCAL_STORAGE_SYSTEM_PROMPT_KEY = 'aiChatSystemPrompt';
const LOCAL_STORAGE_MESSAGES_KEY = 'aiChatMessages';
const LOCAL_STORAGE_SELECTED_SYSTEM_PROMPT_TITLE_KEY = 'aiChatSelectedSystemPromptTitle';
const LOCAL_STORAGE_CONVERSATION_ENABLED_KEY = 'aiChatConversationEnabled';
const LOCAL_STORAGE_SELECTED_TTS_VOICE_KEY = 'aiChatSelectedTTSVoice';
const LOCAL_STORAGE_SELECTED_CODE_FILTER_KEY = 'aiChatSelectedCodeFilter';

class AIChat extends HTMLElement {
    constructor() {
        super();
        this.attachShadow({ mode: 'open' });
        this.models = [];
        this.currentModel = "openai"; // Default model
        this.systemPrompt = "You are a helpful AI assistant.";
        this.systemPrompts = {};
        this.currentSystemPromptTitle = "";
        this.onCloseCallback = null;
        this.chatTitle = null;
        this.conversationEnabled = false;
        this.ttsVoices = [];
        this.selectedTTSVoiceURI = null;
        this.speechRecognition = null;
        this.isListening = false;
        this.currentSpeechRecognitionText = '';
        this.aiIsSpeaking = false;
        this.currentUtterance = null;
        this.ttsQueue = [];
        this.isSpeakingFromQueue = false;
        this.speechBuffer = '';
        this.currentStreamReader = null;
        this.microphonePermissionRequested = false;
        this.voiceInitialized = false;
        this.codeFilter = 'all';
        this.availableCodeTypes = new Set();
        this.apiKey = ''; // NEW: API key storage
        this.render();
    }

    async connectedCallback() {
        // Load API key from localStorage first
        const cachedAPIKey = localStorage.getItem(LOCAL_STORAGE_API_KEY);
        if (cachedAPIKey) {
            this.apiKey = cachedAPIKey;
            console.log(`[AIChat] Loaded cached API key`);
        }

        // Load selected model from localStorage
        const cachedModel = localStorage.getItem(LOCAL_STORAGE_SELECTED_MODEL_KEY);
        if (cachedModel) {
            this.currentModel = cachedModel;
            console.log(`[AIChat] Loaded cached model: ${this.currentModel}`);
        }

        // Fetch and populate system prompts dropdown
        await this.fetchSystemPrompts();

        // Load system prompt logic
        const systemInput = this.shadowRoot.getElementById('systemInput');
        const systemPromptSelect = this.shadowRoot.getElementById('systemPromptSelect');
        const cachedSystemPromptContent = localStorage.getItem(LOCAL_STORAGE_SYSTEM_PROMPT_KEY);
        if (cachedSystemPromptContent) {
            this.systemPrompt = cachedSystemPromptContent;
            console.log(`[AIChat] Loaded cached system prompt content: "${this.systemPrompt}"`);
            const foundKey = Object.keys(this.systemPrompts).find(key => this.systemPrompts[key] === cachedSystemPromptContent);
            if (foundKey) {
                this.currentSystemPromptTitle = foundKey;
                if (systemPromptSelect) systemPromptSelect.value = this.currentSystemPromptTitle;
                console.log(`[AIChat] System prompt dropdown set to predefined: ${this.currentSystemPromptTitle}`);
            } else {
                this.currentSystemPromptTitle = "custom";
                if (systemPromptSelect) systemPromptSelect.value = "custom";
                console.log(`[AIChat] System prompt dropdown set to custom`);
            }
        } else {
            const cachedSystemPromptTitle = localStorage.getItem(LOCAL_STORAGE_SELECTED_SYSTEM_PROMPT_TITLE_KEY);
            if (cachedSystemPromptTitle && this.systemPrompts[cachedSystemPromptTitle]) {
                this.currentSystemPromptTitle = cachedSystemPromptTitle;
                this.systemPrompt = this.systemPrompts[this.currentSystemPromptTitle];
                if (systemPromptSelect) systemPromptSelect.value = cachedSystemPromptTitle;
                console.log(`[AIChat] Loaded cached system prompt title: ${cachedSystemPromptTitle}`);
            } else if (Object.keys(this.systemPrompts).length > 0) {
                const defaultTitle = Object.keys(this.systemPrompts)[0];
                this.currentSystemPromptTitle = defaultTitle;
                this.systemPrompt = this.systemPrompts[defaultTitle];
                if (systemPromptSelect) systemPromptSelect.value = defaultTitle;
                localStorage.setItem(LOCAL_STORAGE_SELECTED_SYSTEM_PROMPT_TITLE_KEY, defaultTitle);
                localStorage.setItem(LOCAL_STORAGE_SYSTEM_PROMPT_KEY, this.systemPrompt);
                console.log(`[AIChat] Defaulted to first system prompt: ${defaultTitle}`);
            }
        }
        if (systemInput) {
            systemInput.textContent = this.systemPrompt;
            console.log(`[AIChat] System input field set to: "${systemInput.textContent}"`);
        }

        // Clear conversation history on load
        localStorage.removeItem(LOCAL_STORAGE_MESSAGES_KEY);
        this.messages = [{ role: 'system', content: this.systemPrompt }];
        console.log(`[AIChat] Conversation history initialized.`);

        await this.fetchModels();
        this.setupEventListeners();
        this.applyDynamicProperties();
        this.updateTitleBar();

        // Set model dropdown
        this.shadowRoot.getElementById('modelSelect').value = this.currentModel;
        console.log(`[AIChat] Model dropdown set to: ${this.currentModel}`);

        // Load conversation mode settings
        const cachedConversationEnabled = localStorage.getItem(LOCAL_STORAGE_CONVERSATION_ENABLED_KEY);
        this.conversationEnabled = cachedConversationEnabled === 'true';
        this.shadowRoot.getElementById('conversationEnabledCheckbox').checked = this.conversationEnabled;
        this.toggleConversationSettingsVisibility();
        console.log(`[AIChat] Conversation mode enabled: ${this.conversationEnabled}`);

        // Load TTS voices
        await this.loadTTSVoices();

        // Load TTS voice selection
        const cachedTTSVoiceURI = localStorage.getItem(LOCAL_STORAGE_SELECTED_TTS_VOICE_KEY);
        console.log(`[AIChat] Cached TTS Voice URI: "${cachedTTSVoiceURI}"`);
        if (cachedTTSVoiceURI && this.ttsVoices.some(voice => voice.voiceURI === cachedTTSVoiceURI)) {
            this.selectedTTSVoiceURI = cachedTTSVoiceURI;
            console.log(`[AIChat] Cached voice found and will be used.`);
        } else if (this.ttsVoices.length > 0) {
            this.selectedTTSVoiceURI = this.ttsVoices[0].voiceURI;
            localStorage.setItem(LOCAL_STORAGE_SELECTED_TTS_VOICE_KEY, this.selectedTTSVoiceURI);
            console.log(`[AIChat] Defaulting to first available voice.`);
        } else {
            this.selectedTTSVoiceURI = null;
            console.warn("[AIChat] No TTS voices available.");
        }
        this.updateTTSVoiceDisplay();
        console.log(`[AIChat] Final selected TTS Voice URI: "${this.selectedTTSVoiceURI}"`);

        this.initializeSpeechRecognition();
        console.log("[AIChat] AIChat component fully connected and initialized.");

        // Load code filter
        const cachedCodeFilter = localStorage.getItem(LOCAL_STORAGE_SELECTED_CODE_FILTER_KEY);
        if (cachedCodeFilter) {
            this.codeFilter = cachedCodeFilter;
            console.log(`[AIChat] Loaded cached code filter: ${this.codeFilter}`);
        }
        this.populateCodeFilterDropdown();
        this.renderHistory();
    }

    disconnectedCallback() {
        if (this.onCloseCallback) {
            this.onCloseCallback();
        }
        this.stopAIChatResponse();
        console.log('[AIChat] Component disconnected.');
    }

    static get observedAttributes() {
        return ['title', 'onclose'];
    }

    attributeChangedCallback(name, oldValue, newValue) {
        if (name === 'title') {
            this.chatTitle = newValue;
            this.updateTitleBar();
        } else if (name === 'onclose') {
            try {
                this.onCloseCallback = window[newValue] || new Function(newValue);
            } catch (e) {
                console.error(`Error parsing onClose attribute: ${e}`);
                this.onCloseCallback = null;
            }
            this.updateCloseButtonVisibility();
        }
    }

    applyDynamicProperties() {
        if (this.hasAttribute('title')) {
            this.chatTitle = this.getAttribute('title');
        }
        if (this.hasAttribute('onclose')) {
            try {
                this.onCloseCallback = window[this.getAttribute('onclose')] || new Function(this.getAttribute('onclose'));
            } catch (e) {
                console.error(`Error parsing onClose attribute: ${e}`);
                this.onCloseCallback = null;
            }
        }
        this.updateCloseButtonVisibility();
    }

    updateTitleBar() {
        const titleBar = this.shadowRoot.querySelector('.title-bar');
        const titleSpan = this.shadowRoot.querySelector('.title-text');
        if (titleBar && titleSpan) {
            if (this.chatTitle) {
                titleSpan.textContent = this.chatTitle;
                titleBar.style.display = 'flex';
            } else {
                titleBar.style.display = 'none';
            }
        }
    }

    updateCloseButtonVisibility() {
        const closeButton = this.shadowRoot.getElementById('closeButton');
        if (closeButton) {
            closeButton.style.display = this.onCloseCallback ? 'block' : 'none';
        }
    }

    async fetchModels() {
        // Try to load from localStorage first
        const cachedModels = localStorage.getItem(LOCAL_STORAGE_MODELS_KEY);
        if (cachedModels) {
            try {
                this.models = JSON.parse(cachedModels);
                this.populateModelDropdown();
                const isCachedModelAvailable = this.models.some(model => model.id === this.currentModel);
                if (!isCachedModelAvailable && this.models.length > 0) {
                    this.currentModel = this.models[0].id;
                    localStorage.setItem(LOCAL_STORAGE_SELECTED_MODEL_KEY, this.currentModel);
                    console.log('[AIChat] Cached model not available, defaulting to:', this.currentModel);
                }
                console.log('[AIChat] Models loaded from cache.');
            } catch (e) {
                console.warn('[AIChat] Error parsing cached models:', e);
                localStorage.removeItem(LOCAL_STORAGE_MODELS_KEY);
            }
        }

        // Fetch from network
        try {
            console.log('[AIChat] Fetching models from network...');
            const headers = {
                'Content-Type': 'application/json'
            };
            // Add API key if available
            if (this.apiKey) {
                headers['Authorization'] = `Bearer ${this.apiKey}`;
            }
            const response = await fetch(MODELS_URL, { headers });
            if (!response.ok) {
                throw new Error(`HTTP error! status: ${response.status}`);
            }
            const data = await response.json();

            // Handle new format: { object: "list", data: [...] } and old format: [...]
            let modelsArray;
            if (Array.isArray(data)) {
                modelsArray = data;
            } else if (data && Array.isArray(data.data)) {
                modelsArray = data.data;
            } else {
                console.error('[AIChat] Unexpected response format for models endpoint:', data);
                modelsArray = [];
            }

            // Transform models to consistent internal format
            this.models = modelsArray.map(model => ({
                id: model.id || model.name,
                name: model.name || model.id,
                description: model.description || model.name || model.id
            }));
            this.populateModelDropdown();
            localStorage.setItem(LOCAL_STORAGE_MODELS_KEY, JSON.stringify(this.models));
            console.log('[AIChat] Models fetched and cached.');

            const isCurrentModelAvailable = this.models.some(model => model.id === this.currentModel);
            if (!isCurrentModelAvailable && this.models.length > 0) {
                this.currentModel = this.models[0].id;
                localStorage.setItem(LOCAL_STORAGE_SELECTED_MODEL_KEY, this.currentModel);
                console.log('[AIChat] Current model not available, defaulting to:', this.currentModel);
            }
        } catch (error) {
            console.error("[AIChat] Error fetching models:", error);
            const modelSelect = this.shadowRoot.getElementById('modelSelect');
            if (modelSelect) {
                modelSelect.innerHTML = `<option value="">Error loading models</option>`;
            }
        }
    }

    populateModelDropdown() {
        const modelSelect = this.shadowRoot.getElementById('modelSelect');
        if (!modelSelect) {
            console.error("Model select element not found!");
            return;
        }
        modelSelect.innerHTML = '';
        this.models.forEach(model => {
            const option = document.createElement('option');
            option.value = model.id;
            option.textContent = model.description || model.name || model.id;
            modelSelect.appendChild(option);
        });
        modelSelect.value = this.currentModel;
    }

    async fetchSystemPrompts() {
        const fileName = 'systemPrompts.json';
        try {
            const response = await fetch(fileName);
            if (!response.ok) {
                console.warn(`[AIChat] System prompt JSON file not found: ${fileName}`);
                this.systemPrompts = {};
                return;
            }
            this.systemPrompts = await response.json();
            this.populateSystemPromptDropdown();
            console.log(`[AIChat] System prompts loaded from ${fileName}.`);
        } catch (error) {
            console.error(`[AIChat] Error fetching system prompts:`, error);
            this.systemPrompts = {};
        }
    }

    populateSystemPromptDropdown() {
        const systemPromptSelect = this.shadowRoot.getElementById('systemPromptSelect');
        if (!systemPromptSelect) {
            console.error("System prompt select element not found!");
            return;
        }
        systemPromptSelect.innerHTML = '';
        const customOption = document.createElement('option');
        customOption.value = "custom";
        customOption.textContent = "Custom Prompt";
        systemPromptSelect.appendChild(customOption);
        for (const title in this.systemPrompts) {
            const option = document.createElement('option');
            option.value = title;
            option.textContent = title;
            systemPromptSelect.appendChild(option);
        }
        if (this.currentSystemPromptTitle && systemPromptSelect.querySelector(`option[value="${this.currentSystemPromptTitle}"]`)) {
            systemPromptSelect.value = this.currentSystemPromptTitle;
        } else {
            systemPromptSelect.value = "custom";
        }
        console.log(`[AIChat] System prompt dropdown populated.`);
    }

    stripHtml(html) {
        const doc = new DOMParser().parseFromString(html, 'text/html');
        return doc.body.textContent || "";
    }

    clearConversation() {
        this.messages = [{ role: 'system', content: this.systemPrompt }];
        localStorage.removeItem(LOCAL_STORAGE_MESSAGES_KEY);
        this.availableCodeTypes.clear();
        this.codeFilter = 'all';
        localStorage.setItem(LOCAL_STORAGE_SELECTED_CODE_FILTER_KEY, this.codeFilter);
        this.populateCodeFilterDropdown();
        this.renderHistory();
        console.log('[AIChat] Conversation history cleared.');
        this.stopAIChatResponse();
    }

    stopAIChatResponse() {
        console.log('[AIChat] Stopping ongoing AI response process.');
        if (this.currentStreamReader) {
            try {
                this.currentStreamReader.cancel();
                console.log('[AIChat] Response stream cancelled.');
            } catch (e) {
                console.error('[AIChat] Error cancelling stream reader:', e);
            } finally {
                this.currentStreamReader = null;
            }
        }
        if (window.speechSynthesis) {
            window.speechSynthesis.cancel();
            this.aiIsSpeaking = false;
            this.isSpeakingFromQueue = false;
            this.ttsQueue = [];
            this.currentUtterance = null;
            this.speechBuffer = '';
            console.log('[AIChat] TTS cancelled and queue cleared.');
        }
        if (this.isListening) {
            this.stopListening();
            console.log('[AIChat] Speech recognition stopped.');
        }
        this.updateConversationButtonState();
    }

    setupEventListeners() {
        const sendButton = this.shadowRoot.getElementById('sendButton');
        const modelSelect = this.shadowRoot.getElementById('modelSelect');
        const systemPromptButton = this.shadowRoot.getElementById('systemPromptButton');
        const clearChatButton = this.shadowRoot.getElementById('clearChatButton');
        const systemPromptSelect = this.shadowRoot.getElementById('systemPromptSelect');
        const closeButton = this.shadowRoot.getElementById('closeButton');
        const systemInputContainer = this.shadowRoot.getElementById('systemInputContainer');
        const systemInput = this.shadowRoot.getElementById('systemInput');
        const textInputDiv = this.shadowRoot.getElementById('textInput');
        const apiKeyInput = this.shadowRoot.getElementById('apiKeyInput'); // NEW
        const conversationEnabledCheckbox = this.shadowRoot.getElementById('conversationEnabledCheckbox');
        const ttsVoiceSelect = this.shadowRoot.getElementById('ttsVoiceSelect');
        const testTTSButton = this.shadowRoot.getElementById('testTTSButton');
        const ttsVoiceSettingsButton = this.shadowRoot.getElementById('ttsVoiceSettingsButton');
        const conversationModeButton = this.shadowRoot.getElementById('conversationModeButton');
        const conversationBigButton = this.shadowRoot.getElementById('conversationBigButton');
        const exitConversationButton = this.shadowRoot.getElementById('exitConversationButton');
        const codeFilterSelect = this.shadowRoot.getElementById('codeFilterSelect');
        const copyConversationButton = this.shadowRoot.getElementById('copyConversationButton');
        const pasteConversationButton = this.shadowRoot.getElementById('pasteConversationButton');

        if (sendButton) sendButton.addEventListener('click', () => this.sendMessage());
        if (modelSelect) {
            modelSelect.addEventListener('change', (event) => {
                this.currentModel = event.target.value;
                localStorage.setItem(LOCAL_STORAGE_SELECTED_MODEL_KEY, this.currentModel);
                console.log(`[AIChat] Model changed to: ${this.currentModel}`);
            });
        }
        if (systemPromptButton) systemPromptButton.addEventListener('click', () => {
            systemInputContainer.style.display = systemInputContainer.style.display === 'none' ? 'block' : 'none';
        });
        if (clearChatButton) clearChatButton.addEventListener('click', () => this.clearConversation());

        // NEW: API Key input listener
        if (apiKeyInput) {
            apiKeyInput.addEventListener('input', (event) => {
                this.apiKey = event.target.value.trim();
                localStorage.setItem(LOCAL_STORAGE_API_KEY, this.apiKey);
                console.log(`[AIChat] API key updated and saved.`);
            });
        }

        if (systemPromptSelect) {
            systemPromptSelect.addEventListener('change', (event) => {
                const selectedTitle = event.target.value;
                const systemInput = this.shadowRoot.getElementById('systemInput');
                if (selectedTitle === "custom") {
                    systemInput.textContent = this.systemPrompt;
                    this.currentSystemPromptTitle = "custom";
                    console.log(`[AIChat] System prompt set to 'custom'.`);
                } else if (this.systemPrompts[selectedTitle]) {
                    this.systemPrompt = this.systemPrompts[selectedTitle];
                    this.currentSystemPromptTitle = selectedTitle;
                    systemInput.textContent = this.systemPrompt;
                    console.log(`[AIChat] System prompt changed to: ${selectedTitle}`);
                }
                localStorage.setItem(LOCAL_STORAGE_SYSTEM_PROMPT_KEY, this.systemPrompt);
                localStorage.setItem(LOCAL_STORAGE_SELECTED_SYSTEM_PROMPT_TITLE_KEY, this.currentSystemPromptTitle);
                if (this.messages.length > 0 && this.messages[0].role === 'system') {
                    this.messages[0].content = this.systemPrompt;
                } else {
                    this.messages.unshift({ role: 'system', content: this.systemPrompt });
                }
            });
        }

        if (systemInput) {
            systemInput.addEventListener('input', (event) => {
                this.systemPrompt = this.stripHtml(event.target.innerHTML).trim();
                localStorage.setItem(LOCAL_STORAGE_SYSTEM_PROMPT_KEY, this.systemPrompt);
                const currentDropdownValue = systemPromptSelect ? systemPromptSelect.value : "";
                if (systemInput.textContent.trim() !== "" && (currentDropdownValue === "" || (this.systemPrompts[currentDropdownValue] !== systemInput.textContent.trim()))) {
                    this.currentSystemPromptTitle = "custom";
                    if (systemPromptSelect) systemPromptSelect.value = "custom";
                    localStorage.setItem(LOCAL_STORAGE_SELECTED_SYSTEM_PROMPT_TITLE_KEY, "custom");
                    console.log(`[AIChat] System input manually edited.`);
                }
                if (this.messages.length > 0 && this.messages[0].role === 'system') {
                    this.messages[0].content = this.systemPrompt;
                } else {
                    this.messages.unshift({ role: 'system', content: this.systemPrompt });
                }
            });
        }

        if (textInputDiv) {
            textInputDiv.addEventListener('keydown', (event) => {
                if (event.key === 'Enter' && !event.shiftKey) {
                    event.preventDefault();
                    this.sendMessage();
                }
            });
        }

        if (closeButton) {
            closeButton.addEventListener('click', () => {
                if (this.onCloseCallback) {
                    this.onCloseCallback();
                }
                this.remove();
                console.log('[AIChat] Component removed.');
            });
        }

        if (conversationEnabledCheckbox) {
            conversationEnabledCheckbox.addEventListener('change', (event) => {
                this.conversationEnabled = event.target.checked;
                localStorage.setItem(LOCAL_STORAGE_CONVERSATION_ENABLED_KEY, this.conversationEnabled);
                this.toggleConversationSettingsVisibility();
                console.log(`[AIChat] Conversation mode: ${this.conversationEnabled}`);
                if (!this.conversationEnabled) {
                    this.stopAIChatResponse();
                }
            });
        }

        if (ttsVoiceSettingsButton) {
            ttsVoiceSettingsButton.addEventListener('click', () => {
                const isHidden = ttsVoiceSelect.style.display === 'none' || ttsVoiceSelect.style.display === '';
                ttsVoiceSelect.style.display = isHidden ? 'block' : 'none';
            });
        }

        if (ttsVoiceSelect) {
            ttsVoiceSelect.addEventListener('change', (event) => {
                this.selectedTTSVoiceURI = event.target.value;
                localStorage.setItem(LOCAL_STORAGE_SELECTED_TTS_VOICE_KEY, this.selectedTTSVoiceURI);
                this.updateTTSVoiceDisplay();
            });
        }

        if (testTTSButton) {
            testTTSButton.addEventListener('click', () => {
                this.stopAIChatResponse();
                this.speak("This is a test of the selected voice.");
            });
        }

        if (conversationModeButton) {
            conversationModeButton.addEventListener('click', () => {
                console.log('[AIChat] Entering conversation mode.');
                this.enterConversationMode();
            });
        }

        if (conversationBigButton) {
            conversationBigButton.addEventListener('click', () => {
                if (!this.conversationEnabled) {
                    console.warn('[AIChat] Conversation mode not enabled.');
                    return;
                }
                if (!this.microphonePermissionRequested) {
                    console.log('[AIChat] Requesting microphone permission.');
                    this.requestMicrophonePermission();
                } else if (!this.voiceInitialized) {
                    console.log('[AIChat] Initializing voice and starting listening.');
                    this.initializeTTSAndStartListening();
                } else if (this.aiIsSpeaking || this.isListening) {
                    console.log('[AIChat] Stopping AI speech/listening.');
                    this.stopAIChatResponse();
                } else {
                    console.log('[AIChat] Starting continuous listening.');
                    this.startContinuousListening();
                }
            });
        }

        if (exitConversationButton) {
            exitConversationButton.addEventListener('click', () => {
                console.log('[AIChat] Exiting conversation mode.');
                this.exitConversationMode();
            });
        }

        if (codeFilterSelect) {
            codeFilterSelect.addEventListener('change', (event) => {
                this.codeFilter = event.target.value;
                localStorage.setItem(LOCAL_STORAGE_SELECTED_CODE_FILTER_KEY, this.codeFilter);
                console.log(`[AIChat] Code filter changed to: ${this.codeFilter}`);
                this.renderHistory();
            });
        }

        if (copyConversationButton) {
            copyConversationButton.addEventListener('click', () => this.copyConversation());
        }
        if (pasteConversationButton) {
            pasteConversationButton.addEventListener('click', () => this.pasteConversation());
        }
    }

    async copyConversation() {
        try {
            // Format the conversation for copying
            const conversationText = this.messages
                .filter(msg => msg.role !== 'system') // Exclude system message
                .map(msg => {
                    const role = msg.role === 'user' ? 'You' : 'AI';
                    return `${role}: ${msg.content}`;
                })
                .join('\n\n');
            
            await navigator.clipboard.writeText(conversationText);
            
            const copyButton = this.shadowRoot.getElementById('copyConversationButton');
            if (copyButton) {
                const originalText = copyButton.innerHTML;
                copyButton.innerHTML = '✅ Copied!';
                setTimeout(() => {
                    copyButton.innerHTML = '📋';
                }, 2000);
            }
            
            console.log('[AIChat] Conversation copied to clipboard.');
            
            // Optional: Speak confirmation if in conversation mode
            if (this.conversationEnabled) {
                this.speak("Conversation copied to clipboard.");
            }
        } catch (err) {
            console.error('[AIChat] Failed to copy conversation:', err);
            const copyButton = this.shadowRoot.getElementById('copyConversationButton');
            if (copyButton) {
                copyButton.innerHTML = '❌ Failed!';
                setTimeout(() => {
                    copyButton.innerHTML = '📋';
                }, 2000);
            }
        }
    }

    async pasteConversation() {
        try {
            const clipboardText = await navigator.clipboard.readText();
            
            if (!clipboardText || clipboardText.trim() === '') {
                console.warn('[AIChat] Clipboard is empty.');
                if (this.conversationEnabled) {
                    this.speak("Clipboard is empty.");
                }
                return;
            }
            
            // Parse the conversation text
            // Expected format: "You: message\n\nAI: response\n\nYou: ..."
            const lines = clipboardText.split('\n\n');
            const newMessages = [{ role: 'system', content: this.systemPrompt }];
            
            for (const line of lines) {
                const trimmedLine = line.trim();
                if (!trimmedLine) continue;
                
                if (trimmedLine.startsWith('You: ')) {
                    newMessages.push({
                        role: 'user',
                        content: trimmedLine.substring(4).trim()
                    });
                } else if (trimmedLine.startsWith('AI: ')) {
                    newMessages.push({
                        role: 'assistant',
                        content: trimmedLine.substring(4).trim()
                    });
                } else {
                    // Handle cases where format might be different
                    // Try to detect role from content
                    if (trimmedLine.includes(':')) {
                        const [rolePart, ...contentParts] = trimmedLine.split(':');
                        const role = rolePart.toLowerCase().includes('you') ? 'user' : 'assistant';
                        newMessages.push({
                            role: role,
                            content: contentParts.join(':').trim()
                        });
                    } else {
                        // Default to assistant if we can't determine
                        newMessages.push({
                            role: 'assistant',
                            content: trimmedLine
                        });
                    }
                }
            }
            
            // Replace the conversation
            this.messages = newMessages;
            localStorage.setItem(LOCAL_STORAGE_MESSAGES_KEY, JSON.stringify(this.messages));
            
            // Update code types set
            this.availableCodeTypes.clear();
            this.messages.forEach(msg => {
                const codeBlockRegex = /```(\S*)[\s\S]*?```/g;
                let match;
                while ((match = codeBlockRegex.exec(msg.content)) !== null) {
                    const lang = match[1];
                    if (lang) {
                        this.availableCodeTypes.add(lang.toLowerCase());
                    }
                }
            });
            
            this.renderHistory();
            
            const pasteButton = this.shadowRoot.getElementById('pasteConversationButton');
            if (pasteButton) {
                const originalText = pasteButton.innerHTML;
                pasteButton.innerHTML = '✅ Pasted!';
                setTimeout(() => {
                    pasteButton.innerHTML = '📋➡️';
                }, 2000);
            }
            
            console.log('[AIChat] Conversation replaced from clipboard.');
            
            if (this.conversationEnabled) {
                this.speak("Conversation replaced from clipboard.");
            }
        } catch (err) {
            console.error('[AIChat] Failed to paste conversation:', err);
            const pasteButton = this.shadowRoot.getElementById('pasteConversationButton');
            if (pasteButton) {
                pasteButton.innerHTML = '❌ Failed!';
                setTimeout(() => {
                    pasteButton.innerHTML = '📋➡️';
                }, 2000);
            }
            
            if (this.conversationEnabled) {
                this.speak("Failed to paste conversation.");
            }
        }
    }

    updateConversationButtonState() {
        const bigButton = this.shadowRoot.getElementById('conversationBigButton');
        if (!bigButton) return;
        if (!this.microphonePermissionRequested) {
            bigButton.textContent = 'ALLOW MICROPHONE';
            bigButton.classList.remove('listening', 'speaking');
        } else if (!this.voiceInitialized) {
            bigButton.textContent = 'INITIALIZE VOICE';
            bigButton.classList.remove('listening', 'speaking');
        } else if (this.aiIsSpeaking) {
            bigButton.textContent = 'AI SPEAKING...';
            bigButton.classList.add('speaking');
            bigButton.classList.remove('listening');
        } else if (this.isListening) {
            bigButton.textContent = 'LISTENING... TAP TO STOP';
            bigButton.classList.add('listening');
            bigButton.classList.remove('speaking');
        } else {
            bigButton.textContent = 'TAP TO SPEAK';
            bigButton.classList.remove('listening');
            bigButton.classList.remove('speaking');
        }
    }

    updateTTSVoiceDisplay() {
        const ttsVoiceDisplayLabel = this.shadowRoot.getElementById('ttsVoiceDisplayLabel');
        const selectedVoice = this.ttsVoices.find(voice => voice.voiceURI === this.selectedTTSVoiceURI);
        if (ttsVoiceDisplayLabel) {
            ttsVoiceDisplayLabel.textContent = selectedVoice ? selectedVoice.name : 'No Voice Selected';
            const ttsVoiceSelect = this.shadowRoot.getElementById('ttsVoiceSelect');
            if (ttsVoiceSelect) {
                ttsVoiceSelect.value = this.selectedTTSVoiceURI || "";
            }
        }
    }

    toggleConversationSettingsVisibility() {
        const ttsVoiceSettingsGroup = this.shadowRoot.getElementById('ttsVoiceSettingsGroup');
        const conversationModeButton = this.shadowRoot.getElementById('conversationModeButton');
        if (ttsVoiceSettingsGroup) {
            ttsVoiceSettingsGroup.style.display = this.conversationEnabled ? 'flex' : 'none';
        }
        if (conversationModeButton) {
            conversationModeButton.style.display = this.conversationEnabled ? 'block' : 'none';
        }
    }

    populateCodeFilterDropdown() {
        const codeFilterSelect = this.shadowRoot.getElementById('codeFilterSelect');
        if (!codeFilterSelect) {
            console.error("Code filter select element not found!");
            return;
        }
        const currentSelection = codeFilterSelect.value;
        codeFilterSelect.innerHTML = '';
        const addOption = (value, text) => {
            const option = document.createElement('option');
            option.value = value;
            option.textContent = text;
            codeFilterSelect.appendChild(option);
        };
        addOption('all', 'Show All Messages');
        addOption('no-code', 'No Code Messages');
        addOption('all-code', 'All Code Messages');
        Array.from(this.availableCodeTypes).sort().forEach(type => {
            addOption(type, `Code: ${type.toUpperCase()}`);
        });
        if (this.codeFilter && codeFilterSelect.querySelector(`option[value="${this.codeFilter}"]`)) {
            codeFilterSelect.value = this.codeFilter;
        } else {
            codeFilterSelect.value = 'all';
            this.codeFilter = 'all';
            localStorage.setItem(LOCAL_STORAGE_SELECTED_CODE_FILTER_KEY, this.codeFilter);
        }
    }

    renderHistory() {
        const rawTextOutputDiv = this.shadowRoot.getElementById('rawTextOutput');
        if (!rawTextOutputDiv) return;
        rawTextOutputDiv.innerHTML = '';
        const displayMessages = this.messages.filter(msg => msg.role !== 'system');
        displayMessages.forEach(msg => {
            const codeBlockRegex = /```(\S*)\n([\s\S]*?)```/g;
            let match;
            let lastIndex = 0;
            const fragment = document.createDocumentFragment();
            let containsCode = false;
            while ((match = codeBlockRegex.exec(msg.content)) !== null) {
                containsCode = true;
                const [fullMatch, lang, code] = match;
                const precedingText = msg.content.substring(lastIndex, match.index).trim();
                if (precedingText) {
                    const p = document.createElement('p');
                    p.textContent = precedingText;
                    fragment.appendChild(p);
                }
                const codeBlockContainer = document.createElement('div');
                codeBlockContainer.classList.add('code-block-container');
                const header = document.createElement('div');
                header.classList.add('code-block-header');
                const langSpan = document.createElement('span');
                langSpan.classList.add('code-lang');
                langSpan.textContent = lang || 'plaintext';
                header.appendChild(langSpan);
                const copyButton = document.createElement('button');
                copyButton.classList.add('copy-button');
                copyButton.innerHTML = '📋 Copy';
                copyButton.title = 'Copy code to clipboard';
                copyButton.onclick = () => this.copyToClipboard(code, copyButton);
                header.appendChild(copyButton);
                codeBlockContainer.appendChild(header);
                const pre = document.createElement('pre');
                const codeElement = document.createElement('code');
                codeElement.textContent = code;
                pre.appendChild(codeElement);
                codeBlockContainer.appendChild(pre);
                fragment.appendChild(codeBlockContainer);
                if (msg.role === 'assistant' && lang) {
                    this.availableCodeTypes.add(lang.toLowerCase());
                }
                lastIndex = match.index + fullMatch.length;
            }
            const remainingText = msg.content.substring(lastIndex).trim();
            if (remainingText || (!containsCode && msg.content.trim())) {
                const p = document.createElement('p');
                p.textContent = remainingText || msg.content;
                fragment.appendChild(p);
            }
            let shouldDisplay = false;
            if (this.codeFilter === 'all') {
                shouldDisplay = true;
            } else if (this.codeFilter === 'no-code') {
                shouldDisplay = !containsCode;
            } else if (this.codeFilter === 'all-code') {
                shouldDisplay = containsCode;
            } else {
                const filterLang = this.codeFilter;
                const messageContainsFilteredCode = [...msg.content.matchAll(codeBlockRegex)].some(([_, lang]) => lang.toLowerCase() === filterLang);
                shouldDisplay = messageContainsFilteredCode;
            }
            if (shouldDisplay) {
                if (!containsCode) {
                    const outerP = document.createElement('p');
                    outerP.textContent = `${msg.role === 'user' ? 'You' : 'AI'}: ${msg.content}`;
                    rawTextOutputDiv.appendChild(outerP);
                } else {
                    if (fragment.firstChild && fragment.firstChild.tagName === 'P') {
                        fragment.firstChild.textContent = `${msg.role === 'user' ? 'You' : 'AI'}: ${fragment.firstChild.textContent}`;
                    } else if (fragment.firstChild && fragment.firstChild.classList.contains('code-block-container')) {
                        const roleInfo = document.createElement('span');
                        roleInfo.textContent = `${msg.role === 'user' ? 'You' : 'AI'}: `;
                        rawTextOutputDiv.appendChild(roleInfo);
                    }
                    rawTextOutputDiv.appendChild(fragment);
                }
            }
        });
        this.populateCodeFilterDropdown();
        rawTextOutputDiv.scrollTop = rawTextOutputDiv.scrollHeight;
    }

    async copyToClipboard(text, button) {
        try {
            await navigator.clipboard.writeText(text);
            const originalText = button.innerHTML;
            button.innerHTML = '✅ Copied!';
            setTimeout(() => {
                button.innerHTML = originalText;
            }, 2000);
        } catch (err) {
            console.error('[AIChat] Failed to copy text:', err);
            button.innerHTML = '❌ Failed!';
            setTimeout(() => {
                button.innerHTML = '📋 Copy';
            }, 2000);
        }
    }

    async loadTTSVoices() {
        return new Promise(resolve => {
            const speechSynth = window.speechSynthesis;
            if (!speechSynth) {
                console.warn("[AIChat] Speech Synthesis API not supported.");
                resolve();
                return;
            }
            const populateAndResolve = () => {
                this.ttsVoices = speechSynth.getVoices();
                console.log("[AIChat] Loaded TTS voices:", this.ttsVoices.map(v => `${v.name} (${v.lang})`));
                if (this.ttsVoices.length === 0) {
                    console.warn("[AIChat] No TTS voices found.");
                }
                this.populateTTSVoiceDropdown();
                if (!this.selectedTTSVoiceURI && this.ttsVoices.length > 0) {
                    this.selectedTTSVoiceURI = this.ttsVoices[0].voiceURI;
                    localStorage.setItem(LOCAL_STORAGE_SELECTED_TTS_VOICE_KEY, this.selectedTTSVoiceURI);
                }
                this.updateTTSVoiceDisplay();
                resolve();
            };
            if (speechSynth.getVoices().length > 0) {
                populateAndResolve();
            } else {
                speechSynth.onvoiceschanged = populateAndResolve;
                setTimeout(() => {
                    if (this.ttsVoices.length === 0) {
                        populateAndResolve();
                    }
                }, 2000);
            }
        });
    }

    populateTTSVoiceDropdown() {
        const ttsVoiceSelect = this.shadowRoot.getElementById('ttsVoiceSelect');
        if (!ttsVoiceSelect) {
            console.error("TTS voice select element not found!");
            return;
        }
        ttsVoiceSelect.innerHTML = '';
        if (this.ttsVoices.length === 0) {
            const option = document.createElement('option');
            option.value = "";
            option.textContent = "No voices available";
            option.disabled = true;
            ttsVoiceSelect.appendChild(option);
            ttsVoiceSelect.disabled = true;
            return;
        }
        this.ttsVoices.forEach(voice => {
            const option = document.createElement('option');
            option.value = voice.voiceURI;
            option.textContent = `${voice.name} (${voice.lang})`;
            if (voice.default) {
                option.textContent += ' ⭐ Default';
            }
            ttsVoiceSelect.appendChild(option);
        });
        if (this.selectedTTSVoiceURI && ttsVoiceSelect.querySelector(`option[value="${this.selectedTTSVoiceURI}"]`)) {
            ttsVoiceSelect.value = this.selectedTTSVoiceURI;
        } else if (this.ttsVoices.length > 0) {
            this.selectedTTSVoiceURI = this.ttsVoices[0].voiceURI;
            ttsVoiceSelect.value = this.ttsVoices[0].voiceURI;
        } else {
            ttsVoiceSelect.value = "";
        }
        ttsVoiceSelect.disabled = false;
        this.updateTTSVoiceDisplay();
    }

    speak(text) {
        if (!window.speechSynthesis) {
            console.warn("[AIChat] Speech Synthesis API not supported.");
            return;
        }
        if (!this.selectedTTSVoiceURI) {
            console.warn("[AIChat] No TTS voice selected.");
            this.aiIsSpeaking = false;
            this.updateConversationButtonState();
            return;
        }
        const selectedVoice = this.ttsVoices.find(voice => voice.voiceURI === this.selectedTTSVoiceURI);
        if (!selectedVoice) {
            console.warn("[AIChat] Selected TTS voice not found.");
            this.aiIsSpeaking = false;
            this.updateConversationButtonState();
            return;
        }
        this.ttsQueue.push(text);
        console.log(`[AIChat] Text queued for TTS.`);
        if (!this.isSpeakingFromQueue) {
            this._processTTSQueue();
        }
    }

    _processTTSQueue() {
        if (this.ttsQueue.length === 0) {
            console.log('[AIChat] TTS queue is empty.');
            this.isSpeakingFromQueue = false;
            this.aiIsSpeaking = false;
            this.currentUtterance = null;
            this.updateConversationButtonState();
            return;
        }
        this.isSpeakingFromQueue = true;
        const textToSpeak = this.ttsQueue.shift();
        const utterance = new SpeechSynthesisUtterance(textToSpeak);
        const selectedVoice = this.ttsVoices.find(voice => voice.voiceURI === this.selectedTTSVoiceURI);
        utterance.voice = selectedVoice;
        utterance.pitch = 1;
        utterance.rate = 1;
        utterance.onstart = () => {
            console.log(`[AIChat] TTS speaking started.`);
            this.aiIsSpeaking = true;
            this.updateConversationButtonState();
        };
        utterance.onend = () => {
            console.log(`[AIChat] TTS speaking ended.`);
            this.currentUtterance = null;
            this._processTTSQueue();
        };
        utterance.onerror = (event) => {
            console.error('[AIChat] TTS error:', event);
            this.stopAIChatResponse();
        };
        this.currentUtterance = utterance;
        window.speechSynthesis.speak(utterance);
    }

    playSilentSound() {
        const audio = new Audio('silent.mp3');
        audio.volume = 0;
        audio.play().catch(e => console.warn("[AIChat] Failed to play silent sound:", e));
    }

    initializeSpeechRecognition() {
        const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
        if (!SpeechRecognition) {
            console.warn("[AIChat] Speech Recognition API not supported.");
            return;
        }
        this.speechRecognition = new SpeechRecognition();
        this.speechRecognition.continuous = false;
        this.speechRecognition.interimResults = false;
        this.speechRecognition.lang = 'en-US';
        let isInitialPermissionRequest = false;
        this.speechRecognition.onstart = () => {
            console.log('[AIChat] Speech recognition started');
            this.isListening = true;
            this.currentSpeechRecognitionText = '';
            if (!this.microphonePermissionRequested) {
                isInitialPermissionRequest = true;
                this.microphonePermissionRequested = true;
                this.voiceInitialized = false;
                console.log('[AIChat] Microphone permission granted.');
                this.speechRecognition.stop();
            } else {
                console.log('[AIChat] Continuous speech recognition started.');
                this.updateConversationButtonState();
                const textInputDiv = this.shadowRoot.getElementById('textInput');
                if (textInputDiv) textInputDiv.textContent = '';
            }
        };
        this.speechRecognition.onresult = (event) => {
            let finalTranscript = '';
            for (let i = event.resultIndex; i < event.results.length; ++i) {
                if (event.results[i].isFinal) {
                    finalTranscript += event.results[i][0].transcript;
                }
            }
            if (finalTranscript) {
                this.currentSpeechRecognitionText = finalTranscript.trim();
                const textInputDiv = this.shadowRoot.getElementById('textInput');
                if (textInputDiv) {
                    textInputDiv.textContent = this.currentSpeechRecognitionText;
                    console.log(`[AIChat] STT Result: "${this.currentSpeechRecognitionText}"`);
                }
            }
        };
        this.speechRecognition.onerror = (event) => {
            console.error('[AIChat] Speech recognition error:', event.error);
            this.isListening = false;
            if (event.error === 'not-allowed' || event.error === 'permission-denied') {
                this.microphonePermissionRequested = true;
                this.voiceInitialized = false;
                this.updateConversationButtonState();
                if (this.conversationEnabled) {
                    this.speak("Microphone permission denied.");
                }
            } else {
                this.updateConversationButtonState();
                let errorMessage = `Speech recognition error: ${event.error}`;
                if (event.error === 'no-speech') {
                    errorMessage = "No speech detected.";
                } else if (event.error === 'aborted') {
                    console.log("[AIChat] Speech recognition aborted.");
                    if (this.currentSpeechRecognitionText.trim() !== '') {
                        this.sendMessage(this.currentSpeechRecognitionText.trim());
                        this.currentSpeechRecognitionText = '';
                    }
                    return;
                }
                this.speak(errorMessage);
            }
        };
        this.speechRecognition.onend = () => {
            console.log('[AIChat] Speech recognition ended.');
            this.isListening = false;
            if (isInitialPermissionRequest) {
                isInitialPermissionRequest = false;
                console.log('[AIChat] Initial permission session ended.');
                this.updateConversationButtonState();
            } else {
                this.updateConversationButtonState();
                if (this.currentSpeechRecognitionText.trim() !== '') {
                    console.log(`[AIChat] Sending message from STT.`);
                    this.sendMessage(this.currentSpeechRecognitionText.trim());
                    this.currentSpeechRecognitionText = '';
                }
            }
        };
    }

    initializeTTSAndStartListening() {
        if (!this.microphonePermissionRequested) {
            console.warn('[AIChat] Microphone permission not granted.');
            this.updateConversationButtonState();
            return;
        }
        if (this.voiceInitialized) {
            console.warn('[AIChat] Voice already initialized.');
            this.updateConversationButtonState();
            return;
        }
        if (!this.conversationEnabled) {
            console.warn('[AIChat] Conversation mode not enabled.');
            this.updateConversationButtonState();
            return;
        }
        this.voiceInitialized = true;
        this.playSilentSound();
        console.log('[AIChat] Voice initialized. Speaking "Ready to listen."');
        this.speak("Ready to listen.");
        const originalProcessQueue = this._processTTSQueue.bind(this);
        this._processTTSQueue = () => {
            if (this.ttsQueue.length > 0 && this.ttsQueue[0] === "Ready to listen.") {
                const utterance = new SpeechSynthesisUtterance(this.ttsQueue[0]);
                utterance.onend = () => {
                    console.log('[AIChat] "Ready to listen." TTS finished. Starting continuous listening.');
                    this.startContinuousListening();
                    this._processTTSQueue = originalProcessQueue;
                    originalProcessQueue();
                };
                utterance.voice = this.ttsVoices.find(v => v.voiceURI === this.selectedTTSVoiceURI);
                utterance.pitch = 1; utterance.rate = 1;
                utterance.onstart = () => {
                    console.log(`[AIChat] TTS speaking started.`);
                    this.aiIsSpeaking = true;
                    this.updateConversationButtonState();
                };
                utterance.onerror = (event) => {
                    console.error('[AIChat] TTS error during "Ready to listen":', event);
                    this.stopAIChatResponse();
                };
                window.speechSynthesis.speak(utterance);
                this.ttsQueue.shift();
            } else {
                originalProcessQueue();
            }
        };
        this._processTTSQueue();
        this.updateConversationButtonState();
    }

    requestMicrophonePermission() {
        if (!this.speechRecognition) {
            console.error("[AIChat] Speech Recognition not initialized.");
            return;
        }
        console.log('[AIChat] Attempting to trigger microphone permission prompt.');
        const bigButton = this.shadowRoot.getElementById('conversationBigButton');
        if (bigButton) {
            bigButton.textContent = 'CONNECTING MICROPHONE...';
            bigButton.classList.remove('listening', 'speaking');
        }
        try {
            this.speechRecognition.start();
        } catch (e) {
            console.error("[AIChat] Error initiating speech recognition:", e);
            this.microphonePermissionRequested = true;
            this.voiceInitialized = false;
            this.updateConversationButtonState();
            if (this.conversationEnabled) {
                this.speak("Could not access microphone.");
            }
        }
    }

    async startContinuousListening() {
        if (!this.speechRecognition) {
            console.error("[AIChat] Speech Recognition not initialized.");
            return;
        }
        if (!this.microphonePermissionRequested) {
            console.warn("[AIChat] Microphone permission not yet handled.");
            this.updateConversationButtonState();
            return;
        }
        if (!this.voiceInitialized) {
            console.warn("[AIChat] Voice not initialized.");
            this.updateConversationButtonState();
            return;
        }
        if (this.isListening) {
            console.warn("[AIChat] Speech Recognition already listening.");
            this.updateConversationButtonState();
            return;
        }
        if (this.aiIsSpeaking || this.currentStreamReader) {
            console.log('[AIChat] Cancelling ongoing TTS/Stream before starting listening.');
            this.stopAIChatResponse();
            await new Promise(r => setTimeout(r, 100));
        }
        console.log('[AIChat] Attempting to start continuous speech recognition.');
        try {
            this.speechRecognition.continuous = true;
            this.speechRecognition.start();
        } catch (e) {
            console.error("[AIChat] Error starting continuous speech recognition:", e);
            this.isListening = false;
            this.updateConversationButtonState();
            if (e.message.includes("not allowed")) {
                if (this.conversationEnabled) {
                    this.speak("Microphone access issue.");
                }
            }
        }
    }

    stopListening() {
        if (this.speechRecognition && this.isListening) {
            this.speechRecognition.stop();
            console.log('[AIChat] Speech recognition explicitly stopped.');
        } else {
            console.warn("[AIChat] Speech Recognition not active to stop.");
            this.updateConversationButtonState();
        }
    }

    enterConversationMode() {
        const mainChatTool = this.shadowRoot.getElementById('mainChatTool');
        const conversationOverlay = this.shadowRoot.getElementById('conversationOverlay');
        if (mainChatTool && conversationOverlay) {
            mainChatTool.style.display = 'none';
            conversationOverlay.style.display = 'flex';
            console.log('[AIChat] Entered conversation mode overlay.');
        }
        this.stopAIChatResponse();
        this.isListening = false;
        this.updateConversationButtonState();
    }

    exitConversationMode() {
        const mainChatTool = this.shadowRoot.getElementById('mainChatTool');
        const conversationOverlay = this.shadowRoot.getElementById('conversationOverlay');
        if (mainChatTool && conversationOverlay) {
            mainChatTool.style.display = 'flex';
            conversationOverlay.style.display = 'none';
            console.log('[AIChat] Exited conversation mode overlay.');
        }
        this.stopAIChatResponse();
    }

    async sendMessage(userPromptFromSTT = null) {
        const userPrompt = userPromptFromSTT !== null ? userPromptFromSTT : this.stripHtml(this.shadowRoot.getElementById('textInput').innerHTML).trim();
        const temperature = parseFloat(this.shadowRoot.getElementById('temperatureInput').value);
        const rawTextOutputDiv = this.shadowRoot.getElementById('rawTextOutput');
        const textInputDiv = this.shadowRoot.getElementById('textInput');

        // NEW: Check if API key is provided
        if (!this.apiKey || this.apiKey.trim() === '') {
            rawTextOutputDiv.textContent = 'Please enter your API key in the settings.';
            if (this.conversationEnabled && this.shadowRoot.getElementById('conversationOverlay').style.display === 'flex') {
                this.speak("Please enter your API key in the settings.");
            }
            console.warn('[AIChat] Send message failed: No API key provided.');
            return;
        }

        if (this.aiIsSpeaking || this.currentStreamReader) {
            console.log('[AIChat] New message, stopping previous AI response.');
            this.stopAIChatResponse();
        }

        if (!userPrompt) {
            rawTextOutputDiv.textContent = 'Please enter a user prompt.';
            if (this.conversationEnabled && this.shadowRoot.getElementById('conversationOverlay').style.display === 'flex') {
                this.speak("Please enter a user prompt.");
            }
            console.warn('[AIChat] Send message failed: No user prompt.');
            return;
        }

        if (isNaN(temperature) || temperature < 0 || temperature > 1) {
            rawTextOutputDiv.textContent = 'Please enter a valid temperature between 0.0 and 1.0.';
            if (this.conversationEnabled && this.shadowRoot.getElementById('conversationOverlay').style.display === 'flex') {
                this.speak("Please enter a valid temperature.");
            }
            console.warn('[AIChat] Send message failed: Invalid temperature.');
            return;
        }

        this.messages.push({ role: 'user', content: userPrompt });
        this.renderHistory();
        console.log(`[AIChat] User message added.`);
        if (userPromptFromSTT === null) {
            textInputDiv.textContent = '';
        } else {
            textInputDiv.textContent = '';
        }

        const generatingMessageP = document.createElement('p');
        generatingMessageP.textContent = 'AI: Generating response...';
        rawTextOutputDiv.appendChild(generatingMessageP);
        rawTextOutputDiv.scrollTop = rawTextOutputDiv.scrollHeight;

        const payload = {
            "model": this.currentModel,
            "messages": this.messages,
            "temperature": temperature,
            "stream": true
        };

        let fullResponse = '';
        this.speechBuffer = '';
        this.ttsQueue = [];
        this.isSpeakingFromQueue = false;
        console.log(`[AIChat] Sending API request to ${CHAT_COMPLETIONS_URL}`);

        try {
            const headers = {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${this.apiKey}`
            };
            const response = await fetch(CHAT_COMPLETIONS_URL, {
                method: 'POST',
                headers: headers,
                body: JSON.stringify(payload)
            });
            if (!response.ok) {
                throw new Error(`HTTP error! status: ${response.status} - ${await response.text()}`);
            }
            const reader = response.body.getReader();
            this.currentStreamReader = reader;
            const decoder = new TextDecoder('utf-8');
            if (rawTextOutputDiv.contains(generatingMessageP)) {
                rawTextOutputDiv.removeChild(generatingMessageP);
            }
            const aiResponseParagraph = document.createElement('p');
            aiResponseParagraph.textContent = 'AI: ';
            rawTextOutputDiv.appendChild(aiResponseParagraph);
            rawTextOutputDiv.scrollTop = rawTextOutputDiv.scrollHeight;
            console.log('[AIChat] Starting to stream AI response...');
            let streamBuffer = '';
            while (true) {
                const { done, value } = await reader.read();
                if (done) break;
                streamBuffer += decoder.decode(value, { stream: true });
                while (true) {
                    const eventDelimiter = '\n';
                    const eventEndIndex = streamBuffer.indexOf(eventDelimiter);
                    if (eventEndIndex === -1) break;
                    const eventString = streamBuffer.substring(0, eventEndIndex);
                    streamBuffer = streamBuffer.substring(eventEndIndex + eventDelimiter.length);
                    if (eventString.startsWith('data: ')) {
                        const data = eventString.substring(6).trim();
                        if (data === '[DONE]') break;
                        try {
                            const parsedChunk = JSON.parse(data);
                            const content = parsedChunk.choices?.[0]?.delta?.content;
                            if (content) {
                                fullResponse += content;
                                this.speechBuffer += content;
                                aiResponseParagraph.textContent = 'AI: ' + fullResponse;
                                rawTextOutputDiv.scrollTop = rawTextOutputDiv.scrollHeight;
                                if (this.conversationEnabled && this.shadowRoot.getElementById('conversationOverlay').style.display === 'flex') {
                                    const sentenceEndings = /[.!?](\s|$)/;
                                    const MIN_SPEECH_BUFFER_SIZE = 50;
                                    const MAX_BUFFER_WITHOUT_PUNCTUATION = 200;
                                    while (true) {
                                        let match = this.speechBuffer.match(sentenceEndings);
                                        let speakableChunk = '';
                                        if (match) {
                                            const endIndex = match.index + match[0].length;
                                            speakableChunk = this.speechBuffer.substring(0, endIndex);
                                            this.speechBuffer = this.speechBuffer.substring(endIndex);
                                        } else if (this.speechBuffer.length >= MAX_BUFFER_WITHOUT_PUNCTUATION) {
                                            const lastSpaceIndex = this.speechBuffer.substring(0, MAX_BUFFER_WITHOUT_PUNCTUATION).lastIndexOf(' ');
                                            if (lastSpaceIndex !== -1 && lastSpaceIndex > 0) {
                                                speakableChunk = this.speechBuffer.substring(0, lastSpaceIndex + 1);
                                                this.speechBuffer = this.speechBuffer.substring(lastSpaceIndex + 1);
                                            } else {
                                                speakableChunk = this.speechBuffer;
                                                this.speechBuffer = '';
                                            }
                                        } else {
                                            break;
                                        }
                                        if (speakableChunk.trim().length > 0) {
                                            this.speak(speakableChunk.trim());
                                        }
                                        if (this.speechBuffer.length < MIN_SPEECH_BUFFER_SIZE && !match && this.speechBuffer.length < MAX_BUFFER_WITHOUT_PUNCTUATION) {
                                            break;
                                        }
                                    }
                                }
                            }
                        } catch (jsonError) {
                            // Non-JSON data or markers
                        }
                    }
                }
                if (streamBuffer.includes('[DONE]')) break;
            }
            if (this.speechBuffer.trim().length > 0 && this.conversationEnabled && this.shadowRoot.getElementById('conversationOverlay').style.display === 'flex') {
                this.speak(this.speechBuffer.trim());
                this.speechBuffer = '';
            }
            this.messages.push({ role: 'assistant', content: fullResponse });
            localStorage.setItem(LOCAL_STORAGE_MESSAGES_KEY, JSON.stringify(this.messages));
            this.renderHistory();
            console.log(`[AIChat] Full AI response received.`);
        } catch (error) {
            console.error("[AIChat] Error sending message:", error);
            if (rawTextOutputDiv.contains(generatingMessageP)) {
                rawTextOutputDiv.removeChild(generatingMessageP);
            }
            const errorP = document.createElement('p');
            errorP.textContent = `AI: Error: ${error.message}`;
            errorP.style.color = 'red';
            rawTextOutputDiv.appendChild(errorP);
            rawTextOutputDiv.scrollTop = rawTextOutputDiv.scrollHeight;
            this.messages.pop();
            localStorage.setItem(LOCAL_STORAGE_MESSAGES_KEY, JSON.stringify(this.messages));
            if (this.conversationEnabled && this.shadowRoot.getElementById('conversationOverlay').style.display === 'flex') {
                this.speak(`Error: ${error.message}`);
            }
            this.stopAIChatResponse();
        } finally {
            this.currentStreamReader = null;
        }
    }

    render() {
        this.shadowRoot.innerHTML = `
<style>
:host {
    display: flex;
    flex-direction: column;
    width: 100%;
    height: 100%;
    box-sizing: border-box;
    font-family: 'Space Mono', 'Courier New', monospace;
    background-color: #fcfcfc;
    color: #333;
    overflow: hidden;
    position: relative;
}
#mainChatTool {
    display: flex;
    flex-direction: column;
    width: 100%;
    height: 100%;
}
.section {
    padding: 8px 10px;
    border-bottom: 1px solid #eee;
}
.section:last-of-type {
    border-bottom: none;
}
.title-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-weight: bold;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    flex-shrink: 0;
    padding-bottom: 5px;
}
.title-text {
    overflow: hidden;
    text-overflow: clip;
    white-space: nowrap;
}
.top-menu {
    display: flex;
    justify-content: space-between;
    align-items: center;
    flex-shrink: 0;
}
.top-menu > div {
    display: flex;
    gap: 8px;
    flex-grow: 1;
    min-width: 0;
    align-items: center;
}
.top-menu button, .top-menu select {
    padding: 6px 10px;
    border: 1px solid #ddd;
    border-radius: 4px;
    background-color: #fff;
    cursor: pointer;
    font-family: inherit;
    font-size: 0.9em;
    color: #333;
    box-sizing: border-box;
}
.top-menu button:hover, .top-menu select:hover {
    background-color: #e9e9e9;
}
.top-menu .icon-button {
    font-size: 1.1em;
    flex-shrink: 0;
}
#modelSelect, #systemPromptSelect, #codeFilterSelect {
    flex-grow: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}
#systemInputContainer {
    display: none;
    padding-top: 10px;
    padding-bottom: 5px;
}
.input-group {
    margin-bottom: 8px;
}
.input-group label {
    display: block;
    margin-bottom: 4px;
    font-weight: bold;
    font-size: 0.85em;
    color: #555;
}
.input-group input[type="number"],
.input-group input[type="password"] {
    width: calc(100% - 2px);
    padding: 8px;
    border: 1px solid #ddd;
    border-radius: 4px;
    font-size: 0.9em;
    box-sizing: border-box;
    font-family: inherit;
    color: #333;
}
.input-group select {
    width: calc(100% - 2px);
    padding: 8px;
    border: 1px solid #ddd;
    border-radius: 4px;
    font-size: 0.9em;
    box-sizing: border-box;
    font-family: inherit;
    color: #333;
}
.checkbox-group {
    display: flex;
    align-items: center;
    margin-bottom: 8px;
    gap: 5px;
}
.checkbox-group input[type="checkbox"] {
    width: auto;
    margin: 0;
}
.checkbox-group label {
    margin-bottom: 0;
    font-weight: normal;
}
.tts-settings-group {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
}
.tts-settings-group > div {
    display: flex;
    align-items: center;
    gap: 5px;
    flex-shrink: 0;
}
#ttsVoiceSelect {
    flex-grow: 1;
    min-width: 150px;
    display: none;
}
#textInput, #systemInput {
    flex-grow: 1;
    border: 1px solid #ddd;
    background-color: #fff;
    padding: 8px;
    min-height: 30px;
    max-height: 120px;
    overflow-y: auto;
    border-radius: 4px;
    cursor: text;
    font-family: inherit;
    font-size: 0.95em;
    line-height: 1.4;
    box-sizing: border-box;
    color: #333;
    margin: 0;
}
#textInput[contenteditable="true"]:focus,
#systemInput[contenteditable="true"]:focus {
    outline: none;
    border-color: #007bff;
    box-shadow: 0 0 0 2px rgba(0, 123, 255, 0.25);
}
#textInput:empty:before, #systemInput:empty:before {
    content: attr(placeholder);
    color: #aaa;
    pointer-events: none;
    display: block;
}
.chat-area {
    flex-grow: 1;
    overflow-x: auto;
    overflow-y: auto;
    font-size: 0.95em;
    line-height: 1.4;
    background-color: #fff;
    min-height: 50px;
    box-sizing: border-box;
    padding: 10px;
    border: none;
    border-radius: 0;
    outline: none;
}
.chat-area p {
    margin: 0 0 8px 0;
    white-space: pre-wrap;
    word-break: normal;
}
.chat-area p:last-child {
    margin-bottom: 0;
}
.code-block-container {
    background-color: #f4f4f4;
    border: 1px solid #e1e1e1;
    border-radius: 5px;
    margin: 10px 0;
    overflow: hidden;
}
.code-block-header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    background-color: #e9e9e9;
    padding: 5px 10px;
    border-bottom: 1px solid #e1e1e1;
    font-size: 0.8em;
    color: #555;
}
.code-lang {
    font-weight: bold;
    text-transform: uppercase;
}
.code-block-container pre {
    margin: 0;
    padding: 10px;
    overflow-x: auto;
    font-size: 0.9em;
    line-height: 1.3;
    white-space: pre-wrap;
    word-break: break-all;
}
.code-block-container code {
    display: block;
}
.copy-button {
    background-color: #007bff;
    color: white;
    border: none;
    border-radius: 3px;
    padding: 3px 8px;
    font-size: 0.8em;
    cursor: pointer;
    display: flex;
    align-items: center;
    gap: 5px;
}
.copy-button:hover {
    background-color: #0056b3;
}
.input-area-wrapper {
    display: flex;
    align-items: flex-end;
    gap: 8px;
    flex-shrink: 0;
    padding-top: 8px;
}
#sendButton {
    padding: 8px 14px;
    background-color: #007bff;
    color: white;
    border: none;
    border-radius: 4px;
    cursor: pointer;
    font-size: 1.4em;
    flex-shrink: 0;
    line-height: 1;
}
#sendButton:hover {
    background-color: #0056b3;
}
.close-button {
    background: none;
    border: none;
    font-size: 1.3em;
    cursor: pointer;
    color: #888;
    padding: 0;
}
.close-button:hover {
    color: #333;
}
#conversationOverlay {
    position: absolute;
    top: 0;
    left: 0;
    width: 100%;
    height: 100%;
    background-color: rgba(0, 0, 0, 0.9);
    display: none;
    flex-direction: column;
    justify-content: center;
    align-items: center;
    z-index: 99999999999;
    gap: 20px;
}
#conversationBigButton {
    width: 80%;
    height: 80%;
    max-width: 500px;
    max-height: 500px;
    background-color: #007bff;
    color: white;
    border: none;
    border-radius: 50%;
    font-size: 2.5em;
    cursor: pointer;
    display: flex;
    justify-content: center;
    align-items: center;
    transition: background-color 0.3s ease, transform 0.1s ease;
    text-align: center;
    user-select: none;
    font-weight: bold;
    flex-direction: column;
    padding: 20px;
    box-sizing: border-box;
    line-height: 1.2;
}
#conversationBigButton:hover {
    background-color: #0056b3;
}
#conversationBigButton.listening {
    background-color: #dc3545;
    box-shadow: 0 0 0 0.5em rgba(220, 53, 69, 0.5);
    animation: pulse 1.5s infinite;
}
#conversationBigButton.speaking {
    background-color: #ffc107;
    color: #333;
    box-shadow: 0 0 0 0.5em rgba(255, 193, 7, 0.5);
    animation: pulse-orange 1.5s infinite;
}
@keyframes pulse-orange {
    0% { box-shadow: 0 0 0 0 rgba(255, 193, 7, 0.5); }
    70% { box-shadow: 0 0 0 1em rgba(255, 193, 7, 0); }
    100% { box-shadow: 0 0 0 0 rgba(255, 193, 7, 0); }
}
@keyframes pulse {
    0% { box-shadow: 0 0 0 0 rgba(220, 53, 69, 0.5); }
    70% { box-shadow: 0 0 0 1em rgba(220, 53, 69, 0); }
    100% { box-shadow: 0 0 0 0 rgba(220, 53, 69, 0); }
}
#exitConversationButton {
    background: none;
    border: 1px solid white;
    color: white;
    padding: 10px 20px;
    border-radius: 5px;
    cursor: pointer;
    font-size: 1em;
    position: absolute;
    bottom: 20px;
    left: 50%;
    transform: translateX(-50%);
    z-index: 1001;
}
#exitConversationButton:hover {
    background-color: rgba(255, 255, 255, 0.2);
}
</style>
<div id="mainChatTool" style="display: flex;">
    <div class="title-bar section" style="display: none;">
        <span class="title-text"></span>
        <button id="closeButton" class="close-button" style="display: none;">❌</button>
    </div>
    <div class="top-menu section">
        <div>
            <button id="systemPromptButton" class="icon-button" title="Toggle System Prompt">⚙️</button>
            <select id="modelSelect"></select>
        </div>
        <div>
            <select id="codeFilterSelect" title="Filter messages by code type"></select>
            <button id="copyConversationButton" class="icon-button" title="Copy Entire Conversation">📋</button>
            <button id="pasteConversationButton" class="icon-button" title="Replace Conversation from Clipboard">📋➡️</button>
            <button id="conversationModeButton" class="icon-button" title="Enter Conversation Mode" style="display: none;">🎙️</button>
            <button id="clearChatButton" class="icon-button" title="Clear Conversation">🗑️</button>
        </div>
    </div>
    <div id="systemInputContainer" class="section">
        <div class="input-group">
            <label for="apiKeyInput">API Key:</label>
            <input type="password" id="apiKeyInput" placeholder="Enter your Pollinations API key" value="${this.apiKey || ''}">
        </div>
        <div class="checkbox-group">
            <input type="checkbox" id="conversationEnabledCheckbox">
            <label for="conversationEnabledCheckbox">Enable Conversation Mode</label>
        </div>
        <div class="input-group" id="ttsVoiceSettingsGroup" style="display: none;">
            <label>TTS Voice:</label>
            <div class="tts-settings-group">
                <span id="ttsVoiceDisplayLabel">No Voice Selected</span>
                <button id="testTTSButton" class="icon-button" title="Test Voice">🔊</button>
                <button id="ttsVoiceSettingsButton" class="icon-button" title="Select TTS Voice">⚙️</button>
                <select id="ttsVoiceSelect" style="display: none;"></select>
            </div>
        </div>
        <div class="input-group">
            <label for="systemPromptSelect">System Prompt:</label>
            <select id="systemPromptSelect"></select>
        </div>
        <div class="input-group">
            <div id="systemInput" contenteditable="true" placeholder="You are a helpful AI assistant."></div>
        </div>
        <div class="input-group">
            <label for="temperatureInput">Temperature (0.0 - 1.0):</label>
            <input type="number" id="temperatureInput" value="0.7" min="0" max="1" step="0.1">
        </div>
    </div>
    <div id="rawTextOutput" class="chat-area" spellcheck="false">
        Loading AI Chat...
    </div>
    <div class="input-area-wrapper section">
        <div id="textInput" contenteditable="true" placeholder="Enter your prompt here..."></div>
        <button id="sendButton">➤</button>
    </div>
</div>
<div id="conversationOverlay">
    <button id="conversationBigButton">ALLOW MICROPHONE</button>
    <button id="exitConversationButton">Exit Conversation</button>
</div>
`;
    }
}

if (!customElements.get('ai-chat')) {
    customElements.define('ai-chat', AIChat);
}

const observer = new MutationObserver(mutations => {
    mutations.forEach(mutation => {
        if (mutation.type === 'childList') {
            mutation.addedNodes.forEach(node => {
                if (node.nodeType === 1 && node.tagName === 'AI-CHAT') {
                    // connectedCallback will handle initialization
                }
            });
        }
    });
});

observer.observe(document.body, {
    childList: true,
    subtree: true
});

document.addEventListener('DOMContentLoaded', () => {
    document.querySelectorAll('ai-chat').forEach(chatElement => {
        // connectedCallback will be called automatically
    });
});
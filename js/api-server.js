/* ============================================
   MSFG Dashboard - Server API Integration
   ============================================ */

const ServerAPI = {
    // ========================================
    // GET RESPONSE CACHE (TTL-based)
    // ========================================
    _cache: new Map(),
    _cacheTTLs: {
        '/investors':                    60000,
        '/chat/tags':                    60000,
        '/monday/view-config':           120000,
        '/monday/boards/my-boards':      120000,
        '/me/profile/display-preferences': 60000,
        '/users/directory':              300000,
    },

    _getCached(endpoint) {
        const entry = this._cache.get(endpoint);
        if (!entry) return null;
        if (Date.now() > entry.expires) {
            this._cache.delete(endpoint);
            return null;
        }
        return entry.data;
    },

    _MAX_CACHE_SIZE: 50,

    _setCache(endpoint, data) {
        const ttl = this._cacheTTLs[endpoint];
        if (!ttl) return;
        // Evict oldest entries if cache is full
        if (this._cache.size >= this._MAX_CACHE_SIZE) {
            const oldest = this._cache.keys().next().value;
            this._cache.delete(oldest);
        }
        this._cache.set(endpoint, { data, expires: Date.now() + ttl });
    },

    /** Invalidate a cached endpoint (call after mutations) */
    invalidateCache(endpoint) {
        if (endpoint) {
            this._cache.delete(endpoint);
        } else {
            this._cache.clear();
        }
    },

    // ========================================
    // AUTHENTICATION
    // ========================================
    getAuthToken() {
        // Cognito token: localStorage → shared domain cookie → sessionStorage
        const cookieMatch = document.cookie.match(/(?:^|;\s*)auth_token=([^;]*)/);
        return (
            localStorage.getItem("auth_token") ||
            (cookieMatch ? decodeURIComponent(cookieMatch[1]) : null) ||
            sessionStorage.getItem("auth_token")
        );
    },

    setAuthToken(token, maxAge) {
        localStorage.setItem("auth_token", token);
        // Set shared domain cookie — max-age defaults to 1 hour (matches Cognito access token TTL)
        var age = maxAge || 3600;
        document.cookie = "auth_token=" + encodeURIComponent(token) + "; path=/; domain=.msfgco.com; max-age=" + age + "; SameSite=Strict; Secure";
    },

    clearAuth() {
        localStorage.removeItem("auth_token");
        localStorage.removeItem("refresh_token");
        sessionStorage.removeItem("auth_token");
        // Clear domain cookie
        document.cookie = "auth_token=; path=/; domain=.msfgco.com; expires=Thu, 01 Jan 1970 00:00:00 GMT; Secure";
        // Clear path-only cookie too (legacy)
        document.cookie = "auth_token=; path=/; expires=Thu, 01 Jan 1970 00:00:00 GMT";
    },

    /**
     * Parse JWT expiry without a library (JWTs are base64url).
     * Returns epoch seconds or null.
     */
    _getTokenExpiry(token) {
        try {
            const payload = token.split('.')[1];
            const json = atob(payload.replace(/-/g, '+').replace(/_/g, '/'));
            return JSON.parse(json).exp || null;
        } catch { return null; }
    },

    /**
     * Proactively check if the token is expired or about to expire (within 2 min).
     * If so, refresh BEFORE the request to avoid a 401 round-trip.
     */
    async _ensureFreshToken() {
        const token = this.getAuthToken();
        if (!token) return;
        const exp = this._getTokenExpiry(token);
        if (!exp) return;
        const secondsLeft = exp - Math.floor(Date.now() / 1000);
        if (secondsLeft < 120) {
            await this.refreshAccessToken();
        }
    },

    /**
     * Attempt to silently refresh the access token using the stored Cognito refresh_token.
     * Returns the new access_token on success, or null on failure.
     *
     * Uses a lock (_refreshPromise) so that concurrent 401 responses
     * coalesce into a single refresh call instead of racing.
     */
    _refreshPromise: null,

    async refreshAccessToken() {
        // If a refresh is already in flight, wait for it instead of starting another
        if (this._refreshPromise) {
            return this._refreshPromise;
        }

        this._refreshPromise = this._doRefresh();
        try {
            return await this._refreshPromise;
        } finally {
            this._refreshPromise = null;
        }
    },

    async _doRefresh() {
        var refreshToken = localStorage.getItem("refresh_token");
        if (!refreshToken) return null;

        try {
            var response = await fetch(CONFIG.cognito.tokenUrl, {
                method: "POST",
                headers: { "Content-Type": "application/x-www-form-urlencoded" },
                body: new URLSearchParams({
                    grant_type: "refresh_token",
                    client_id: CONFIG.cognito.clientId,
                    refresh_token: refreshToken,
                }),
            });

            if (!response.ok) {
                console.warn("Token refresh failed:", response.status);
                return null;
            }

            var tokens = await response.json();
            // Prefer ID token (has email claim for DB user lookup).
            // Cognito refresh also returns a new id_token.
            var newToken = tokens.id_token || tokens.access_token;
            if (newToken) {
                this.setAuthToken(newToken, tokens.expires_in || 3600);
                return newToken;
            }
            return null;
        } catch (err) {
            console.warn("Token refresh error:", err);
            return null;
        }
    },

    // ========================================
    // REQUEST CORE
    // ========================================
    _httpError(status, statusText, payload) {
        var body = payload && typeof payload === "object" && !Array.isArray(payload)
            ? payload
            : {};
        var message = typeof body.error === "string" && body.error
            ? body.error
            : statusText;
        var error = new Error(message || "Request failed");
        if (Number.isSafeInteger(status) && status >= 400 && status <= 599) {
            error.status = status;
        }

        // Website editor: officer names a refused publication is waiting on (plain strings, bounded).
        if (Array.isArray(body.officers)) {
            error.officers = body.officers.filter(function (name) { return typeof name === "string"; }).slice(0, 50);
        }

        var code = body.code;
        if (typeof code !== "string" || !/^[A-Z][A-Z0-9_]{0,63}$/.test(code)) {
            return error;
        }
        error.code = code;

        if (Number.isSafeInteger(body.currentVersion) && body.currentVersion > 0) {
            error.currentVersion = body.currentVersion;
        }
        if (typeof body.updatedAt === "string"
            && body.updatedAt.length > 0
            && body.updatedAt.length <= 64) {
            error.updatedAt = body.updatedAt;
        }
        var updater = body.updatedBy;
        var updaterKeys = updater && typeof updater === "object" && !Array.isArray(updater)
            ? Object.keys(updater)
            : [];
        var updaterDescriptors = updaterKeys.length === 2
            ? Object.getOwnPropertyDescriptors(updater)
            : {};
        if (updater && typeof updater === "object" && !Array.isArray(updater)
            && updaterKeys.length === 2
            && updaterKeys.includes("id") && updaterKeys.includes("name")
            && updaterDescriptors.id && Object.prototype.hasOwnProperty.call(updaterDescriptors.id, "value")
            && updaterDescriptors.name && Object.prototype.hasOwnProperty.call(updaterDescriptors.name, "value")
            && Number.isSafeInteger(updaterDescriptors.id.value) && updaterDescriptors.id.value > 0
            && (updaterDescriptors.name.value === null
                || (typeof updaterDescriptors.name.value === "string"
                    && updaterDescriptors.name.value.length <= 255))) {
            error.updatedBy = {
                id: updaterDescriptors.id.value,
                name: updaterDescriptors.name.value,
            };
        }
        return error;
    },

    async request(endpoint, options = {}) {
        // Proactive refresh: check expiry before sending to avoid 401 round-trip
        await this._ensureFreshToken();

        const url = `${CONFIG.api.baseUrl}${endpoint}`;
        const token = this.getAuthToken();

        const controller = new AbortController();
        const timeoutId = setTimeout(
            () => controller.abort(),
            CONFIG.api.timeout
        );

        const activeRole = localStorage.getItem('active_role');
        const headers = {
            ...(options.headers || {}),
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
            ...(activeRole ? { 'X-Active-Role': activeRole } : {}),
        };

        try {
            const response = await fetch(url, {
                ...options,
                headers,
                signal: controller.signal,
            });

            clearTimeout(timeoutId);

            if (response.status === 401) {
                // Try silent token refresh (coalesced — only one refresh runs at a time)
                var newToken = await this.refreshAccessToken();
                if (newToken) {
                    // Retry the original request with the new token (with timeout)
                    var retryController = new AbortController();
                    var retryTimeoutId = setTimeout(
                        () => retryController.abort(),
                        CONFIG.api.timeout
                    );
                    var retryResponse = await fetch(url, {
                        ...options,
                        headers: {
                            ...(options.headers || {}),
                            Authorization: "Bearer " + newToken,
                        },
                        signal: retryController.signal,
                    });
                    clearTimeout(retryTimeoutId);
                    if (retryResponse.ok) {
                        if (retryResponse.status === 204) return null;
                        return retryResponse.json();
                    }
                    // Retry also got non-200 — but it might be 403 (forbidden, not auth).
                    // Only clear auth if it's still 401.
                    if (retryResponse.status !== 401) {
                        var retryErr = await retryResponse.json().catch(() => ({}));
                        throw this._httpError(retryResponse.status, retryResponse.statusText, retryErr);
                    }
                }
                // Refresh failed or retry still 401 — redirect to login once
                if (!this._redirecting) {
                    this._redirecting = true;
                    console.warn("401 Unauthorized — redirecting to login");
                    this.clearAuth();
                    window.location.href = "/login.html";
                }
                throw new Error("Session expired");
            }

            if (!response.ok) {
                const err = await response.json().catch(() => ({}));
                throw this._httpError(response.status, response.statusText, err);
            }

            if (response.status === 204) return null;
            return response.json();
        } catch (err) {
            console.error(`API Error (${endpoint})`, err);
            throw err;
        }
    },

    async get(endpoint) {
        const cached = this._getCached(endpoint);
        if (cached) return cached;
        const data = await this.request(endpoint, { method: "GET" });
        this._setCache(endpoint, data);
        return data;
    },

    post(endpoint, data) {
        return this.request(endpoint, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(data),
        });
    },

    put(endpoint, data) {
        return this.request(endpoint, {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(data),
        });
    },

    patch(endpoint, data) {
        return this.request(endpoint, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(data),
        });
    },

    delete(endpoint, data) {
        if (data !== undefined) {
            return this.request(endpoint, {
                method: "DELETE",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(data),
            });
        }
        return this.request(endpoint, { method: "DELETE" });
    },

    // ========================================
    // FILE UPLOAD
    // ========================================
    async uploadFile(endpoint, file, extra = {}) {
        const token = this.getAuthToken();
        const form = new FormData();

        form.append("file", file);
        Object.entries(extra).forEach(([k, v]) => form.append(k, v));

        const response = await fetch(`${CONFIG.api.baseUrl}${endpoint}`, {
            method: "POST",
            headers: token ? { Authorization: `Bearer ${token}` } : {},
            body: form,
        });

        if (!response.ok) {
            throw new Error("Upload failed");
        }

        return response.json();
    },

    // ========================================
    // API ENDPOINTS
    // ========================================
    buildQuery(params = {}) {
        const searchParams = new URLSearchParams();
        Object.entries(params).forEach(([key, value]) => {
            if (value === undefined || value === null || value === "") return;
            searchParams.set(key, value);
        });

        const query = searchParams.toString();
        return query ? `?${query}` : "";
    },

    getAnnouncements(status = 'active') {
        return this.get(`/announcements?status=${encodeURIComponent(status)}`);
    },

    createAnnouncement(data) {
        return this.post("/announcements", data);
    },

    generateAnnouncementImage(data) {
        return this.post("/announcements/generate-image", data);
    },

    deleteAnnouncement(id) {
        return this.delete(`/announcements/${id}`);
    },

    createNotification(userId, reminderDate, reminderTime, note) {
        return this.post("/notifications", {
            user_id: userId,
            reminder_date: reminderDate,
            reminder_time: reminderTime,
            note,
        });
    },

    getGoals(userId, periodType, periodValue) {
        if (typeof userId === "string" && userId.startsWith("?")) {
            return this.get(`/goals${userId}`);
        }

        const query = this.buildQuery({
            user_id: userId,
            period_type: periodType,
            period_value: periodValue,
        });
        return this.get(`/goals${query}`);
    },

    updateGoals(data) {
        return this.put("/goals", data);
    },

    getPipeline(userId) {
        const query = this.buildQuery({ user_id: userId });
        return this.get(`/pipeline${query}`);
    },

    updatePipeline(id, fields) {
        return this.put(`/pipeline/${id}`, fields);
    },

    getPipelineSummary(params = {}) {
        const qs = this.buildQuery(params);
        return this.get(`/pipeline/summary${qs}`);
    },

    // Pipeline notes
    getPipelineNotes(pipelineId) {
        return this.get(`/pipeline/${pipelineId}/notes`);
    },
    addPipelineNote(pipelineId, content) {
        return this.post(`/pipeline/${pipelineId}/notes`, { content });
    },
    updatePipelineNote(pipelineId, noteId, content) {
        return this.put(`/pipeline/${pipelineId}/notes/${noteId}`, { content });
    },
    deletePipelineNote(pipelineId, noteId) {
        return this.delete(`/pipeline/${pipelineId}/notes/${noteId}`);
    },
    postMondayComment(pipelineId, body) {
        return this.post(`/pipeline/${pipelineId}/monday-comment`, { body });
    },

    getPreApprovalsSummary(params = {}) {
        const qs = this.buildQuery(params);
        return this.get(`/pre-approvals/summary${qs}`);
    },

    createPreApproval(data) {
        return this.post('/pre-approvals', data);
    },

    updatePreApproval(id, data) {
        return this.put(`/pre-approvals/${id}`, data);
    },

    deletePreApproval(id) {
        return this.delete(`/pre-approvals/${id}`);
    },

    getPreApprovalNotes(paId) {
        return this.get(`/pre-approvals/${paId}/notes`);
    },

    addPreApprovalNote(paId, content) {
        return this.post(`/pre-approvals/${paId}/notes`, { content });
    },

    updatePreApprovalNote(paId, noteId, content) {
        return this.put(`/pre-approvals/${paId}/notes/${noteId}`, { content });
    },

    deletePreApprovalNote(paId, noteId) {
        return this.delete(`/pre-approvals/${paId}/notes/${noteId}`);
    },

    // ========================================
    // CURRENT USER
    // ========================================
    getMe() {
        return this.get("/me");
    },

    // ========================================
    // INVESTORS
    // ========================================
    getInvestors() {
        return this.get("/investors");
    },

    getAllInvestors() {
        return this.get("/investors?directory=true");
    },

    getInvestor(key) {
        return this.get(`/investors/${key}`);
    },

    createInvestor(data) {
        return this.post("/investors", data);
    },

    updateInvestor(idOrKey, data) {
        return this.put(`/investors/${idOrKey}`, data);
    },

    deleteInvestor(idOrKey) {
        return this.delete(`/investors/${idOrKey}`);
    },

    // Investor tags (managed)
    getInvestorTags() {
        return this.get('/investors/tags');
    },
    /** Returns { investor_id: [tag_name, ...] } map for search */
    getInvestorNoteTags() {
        return this.get('/investors/note-tags');
    },
    createInvestorTag(name, color) {
        return this.post('/investors/tags', { name, color });
    },
    deleteInvestorTag(tagId) {
        return this.delete(`/investors/tags/${tagId}`);
    },

    // Investor notes
    getInvestorNotes(investorId) {
        return this.get(`/investors/${investorId}/notes`);
    },
    addInvestorNote(investorId, content, tagIds) {
        return this.post(`/investors/${investorId}/notes`, { content, tag_ids: tagIds || [] });
    },
    updateInvestorNote(investorId, noteId, content, tagIds) {
        return this.put(`/investors/${investorId}/notes/${noteId}`, { content, tag_ids: tagIds || [] });
    },
    deleteInvestorNote(investorId, noteId) {
        return this.delete(`/investors/${investorId}/notes/${noteId}`);
    },

    /** Get presigned upload URL for an investor logo */
    getInvestorLogoUploadUrl(investorId, fileName, fileType, fileSize) {
        return this.post(`/investors/${investorId}/logo/upload-url`, { fileName, fileType, fileSize });
    },

    /** Confirm logo upload — saves S3 key in DB */
    confirmInvestorLogo(investorId, fileKey) {
        return this.put(`/investors/${investorId}/logo/confirm`, { fileKey });
    },

    /** Delete investor logo */
    deleteInvestorLogo(investorId) {
        return this.delete(`/investors/${investorId}/logo`);
    },

    /** Replace investor team members */
    updateInvestorTeam(investorId, team) {
        return this.put(`/investors/${investorId}/team`, { team });
    },

    /** Upsert investor lender IDs */
    updateInvestorLenderIds(investorId, data) {
        return this.put(`/investors/${investorId}/lender-ids`, data);
    },

    /** Replace investor mortgagee clauses */
    updateInvestorMortgageeClauses(investorId, clauses) {
        return this.put(`/investors/${investorId}/mortgagee-clauses`, { clauses });
    },

    /** Replace investor links */
    updateInvestorLinks(investorId, links) {
        return this.put(`/investors/${investorId}/links`, { links });
    },

    /** Replace investor turn times */
    updateInvestorTurnTimes(investorId, turnTimes) {
        return this.put(`/investors/${investorId}/turn-times`, { turnTimes });
    },

    /** Investor documents */
    getInvestorDocuments(investorId) {
        return this.get(`/investors/${investorId}/documents`);
    },
    getInvestorDocUploadUrl(investorId, fileName, fileType, fileSize) {
        return this.post(`/investors/${investorId}/documents/upload-url`, { fileName, fileType, fileSize });
    },
    confirmInvestorDoc(investorId, data) {
        return this.post(`/investors/${investorId}/documents/confirm`, data);
    },
    deleteInvestorDoc(investorId, docId) {
        return this.delete(`/investors/${investorId}/documents/${docId}`);
    },

    /** Investor custom toggles */
    getInvestorCustomToggles(investorId) {
        return this.get(`/investors/${investorId}/custom-toggles`);
    },
    createInvestorCustomToggle(investorId, data) {
        return this.post(`/investors/${investorId}/custom-toggles`, data);
    },
    updateInvestorCustomToggle(investorId, toggleId, data) {
        return this.put(`/investors/${investorId}/custom-toggles/${toggleId}`, data);
    },
    deleteInvestorCustomToggle(investorId, toggleId) {
        return this.delete(`/investors/${investorId}/custom-toggles/${toggleId}`);
    },

    // ========================================
    // PROGRAMS
    // ========================================
    getPrograms() { return this.get('/programs'); },
    getProgramCategory(category) { return this.get(`/programs/${category}`); },
    createProgramLink(data) { return this.post('/programs/links', data); },
    updateProgramLink(id, data) { return this.put(`/programs/links/${id}`, data); },
    deleteProgramLink(id) { return this.delete(`/programs/links/${id}`); },
    createProgramNote(data) { return this.post('/programs/notes', data); },
    updateProgramNote(id, data) { return this.put(`/programs/notes/${id}`, data); },
    deleteProgramNote(id) { return this.delete(`/programs/notes/${id}`); },

    // ========================================
    // HR RESOURCES
    // ========================================
    getHRResources() { return this.get('/hr-resources'); },
    getHRCategory(category) { return this.get(`/hr-resources/${category}`); },
    createHRLink(data) { return this.post('/hr-resources/links', data); },
    updateHRLink(id, data) { return this.put(`/hr-resources/links/${id}`, data); },
    deleteHRLink(id) { return this.delete(`/hr-resources/links/${id}`); },
    createHRNote(data) { return this.post('/hr-resources/notes', data); },
    updateHRNote(id, data) { return this.put(`/hr-resources/notes/${id}`, data); },
    deleteHRNote(id) { return this.delete(`/hr-resources/notes/${id}`); },

    // ========================================
    // FUNDED LOANS
    // ========================================
    getFundedLoans(params = {}) {
        const qs = this.buildQuery(params);
        return this.get(`/funded-loans${qs}`);
    },

    getFundedLoansSummary(params = {}) {
        const qs = this.buildQuery(params);
        return this.get(`/funded-loans/summary${qs}`);
    },

    // Funded loan notes
    getFundedLoanNotes(loanId) {
        return this.get(`/funded-loans/${loanId}/notes`);
    },
    addFundedLoanNote(loanId, content) {
        return this.post(`/funded-loans/${loanId}/notes`, { content });
    },
    updateFundedLoanNote(loanId, noteId, content) {
        return this.put(`/funded-loans/${loanId}/notes/${noteId}`, { content });
    },
    deleteFundedLoanNote(loanId, noteId) {
        return this.delete(`/funded-loans/${loanId}/notes/${noteId}`);
    },

    getFundedLoansByLO(params = {}) {
        const qs = this.buildQuery(params);
        return this.get(`/funded-loans/by-lo/summary${qs}`);
    },

    getUploadUrl(fileName, fileType, fileSize) {
        return this.post("/files/upload-url", { fileName, fileType, fileSize });
    },

    async uploadToS3(uploadUrl, file) {
        const response = await fetch(uploadUrl, {
            method: "PUT",
            headers: {
                "Content-Type": file.type || "application/octet-stream",
            },
            body: file,
        });

        if (!response.ok) {
            throw new Error("Upload failed");
        }
        return true;
    },
    // ========================================
    // CHAT + TAGS
    // ========================================
    getChatMessages(params = {}) {
        const qs = this.buildQuery(params);
        return this.get(`/chat/messages${qs}`);
    },

    sendChatMessage(message, tagIds) {
        return this.post("/chat/messages", { message, tag_ids: tagIds || [] });
    },

    editChatMessage(id, message) {
        return this.put(`/chat/messages/${id}`, { message });
    },

    updateMessageTags(messageId, tagIds) {
        return this.put(`/chat/messages/${messageId}/tags`, { tag_ids: tagIds });
    },

    deleteChatMessage(id) {
        return this.delete(`/chat/messages/${id}`);
    },

    // Chat attachments
    getChatAttachmentUploadUrl(messageId, fileName, fileType, fileSize) {
        return this.post(`/chat/messages/${messageId}/attachments/upload-url`, { fileName, fileType, fileSize });
    },

    saveChatAttachment(messageId, attachment) {
        return this.post(`/chat/messages/${messageId}/attachments`, attachment);
    },

    getChatAttachmentDownloadUrl(attachmentId) {
        return this.get(`/chat/attachments/${attachmentId}/download`);
    },

    deleteChatAttachment(attachmentId) {
        return this.delete(`/chat/attachments/${attachmentId}`);
    },

    getChatTags() {
        return this.get("/chat/tags");
    },

    createChatTag(name, color) {
        return this.post("/chat/tags", { name, color });
    },

    deleteChatTag(id) {
        return this.delete(`/chat/tags/${id}`);
    },

    // ========================================
    // MONDAY.COM INTEGRATION
    // ========================================

    /** Fetch board columns from Monday.com (admin) */
    getMondayColumns(boardId) {
        const qs = boardId ? `?board=${boardId}` : '';
        return this.get('/monday/columns' + qs);
    },

    /** List configured boards (with full details) */
    getMondayBoards() {
        return this.get('/monday/boards');
    },

    /** Add a new board */
    addMondayBoard(data) {
        return this.post('/monday/boards', data);
    },

    /** Update board config */
    updateMondayBoard(boardId, data) {
        return this.put(`/monday/boards/${boardId}`, data);
    },

    /** Remove a board */
    deleteMondayBoard(boardId) {
        return this.delete(`/monday/boards/${boardId}`);
    },

    /** Get saved column mappings (admin) */
    getMondayMappings(boardId) {
        const qs = boardId ? `?board=${boardId}` : '';
        return this.get('/monday/mappings' + qs);
    },

    /** Save column mappings (admin) — mappings: [{ mondayColumnId, mondayColumnTitle, pipelineField }] */
    saveMondayMappings(mappings, boardId) {
        return this.post('/monday/mappings', { mappings, boardId });
    },

    /** Trigger a read-only sync from Monday.com → pipeline (admin) */
    syncMonday() {
        return this.post('/monday/sync', {});
    },

    /** Get last sync status */
    getMondaySyncStatus() {
        return this.get('/monday/sync/status');
    },

    /** Get sync history (admin) */
    getMondaySyncLog() {
        return this.get('/monday/sync/log');
    },

    getMondayViewConfig(section = 'pipeline') {
        return this.get(`/monday/view-config?section=${section}`);
    },

    getStatusLabels(section = 'pipeline') {
        return this.get(`/monday/status-labels?section=${encodeURIComponent(section)}`);
    },

    getMondayMyBoards() {
        return this.get('/monday/boards/my-boards');
    },

    registerMondayWebhook(boardId) {
        return this.post('/monday/webhooks/register', { boardId });
    },

    unregisterMondayWebhook(boardId) {
        return this.delete(`/monday/webhooks/${boardId}`);
    },

    // ========================================
    // EMPLOYEE PROFILES
    // ========================================
    getEmployeeContactCard(userId) {
        return this.get(`/users/${userId}/contact-card`);
    },

    getEmployeeProfile(userId) {
        return this.get(`/admin/users/${userId}/profile`);
    },

    updateEmployeeProfile(userId, data) {
        return this.put(`/admin/users/${userId}/profile`, data);
    },

    getEmployeeNotes(userId) {
        return this.get(`/admin/users/${userId}/notes`);
    },

    createEmployeeNote(userId, note) {
        return this.post(`/admin/users/${userId}/notes`, { note });
    },

    deleteEmployeeNote(userId, noteId) {
        return this.delete(`/admin/users/${userId}/notes/${noteId}`);
    },

    getEmployeeDocuments(userId) {
        return this.get(`/admin/users/${userId}/documents`);
    },

    getEmployeeDocDownloadUrl(userId, docId) {
        return this.get(`/admin/users/${userId}/documents/${docId}/download-url`);
    },

    // ========================================
    // GUIDELINES
    // ========================================
    searchGuidelines(q, productType, page, limit) {
        const qs = this.buildQuery({ q, product_type: productType, page, limit });
        return this.get(`/guidelines/search${qs}`);
    },

    getGuidelineFiles() {
        return this.get('/guidelines/files');
    },

    getGuidelineChunk(chunkId) {
        return this.get(`/guidelines/chunks/${chunkId}`);
    },

    getGuidelineUploadUrl(data) {
        return this.post('/guidelines/upload-url', data);
    },

    processGuideline(data) {
        return this.post('/guidelines/process', data);
    },

    deleteGuidelineFile(fileId) {
        return this.delete(`/guidelines/files/${fileId}`);
    },

    getGuidelineFileStatus(fileId) {
        return this.get(`/guidelines/files/${fileId}/status`);
    },

    // ========================================
    // HANDBOOK
    // ========================================
    getHandbookDocuments() {
        return this.get('/handbook/documents');
    },

    getHandbookSectionBySlugs(docSlug, sectionSlug) {
        return this.get(`/handbook/sections/by-slug/${encodeURIComponent(docSlug)}/${encodeURIComponent(sectionSlug)}`);
    },

    searchHandbook(q, limit) {
        const qs = this.buildQuery({ q, limit });
        return this.get(`/handbook/search${qs}`);
    },

    updateHandbookSection(id, data) {
        return this.put(`/handbook/sections/${id}`, data);
    },

    createHandbookSection(docId, data) {
        return this.post(`/handbook/documents/${docId}/sections`, data);
    },

    deleteHandbookSection(id) {
        return this.delete(`/handbook/sections/${id}`);
    },

    // ========================================
    // CHECKLISTS
    // ========================================
    getChecklistTemplates() {
        return this.get('/checklists/templates');
    },
    getChecklistTemplate(id) {
        return this.get(`/checklists/templates/${id}`);
    },
    createChecklistTemplate(data) {
        return this.post('/checklists/templates', data);
    },
    updateChecklistTemplate(id, data) {
        return this.put(`/checklists/templates/${id}`, data);
    },
    deleteChecklistTemplate(id) {
        return this.delete(`/checklists/templates/${id}`);
    },
    /** Returns ARRAY of checklists for the loan (up to 3). */
    getLoanChecklists(sourceType, sourceItemId) {
        return this.get(`/checklists/loan/${sourceType}/${sourceItemId}`);
    },
    /** Upload a PDF and have the backend convert it into a file-local checklist. */
    async createChecklistFromPdf(sourceType, sourceItemId, file) {
        const fd = new FormData();
        fd.append('pdf', file);
        const url = `${CONFIG.api.baseUrl}/checklists/loan/${sourceType}/${sourceItemId}/from-pdf`;
        await this._ensureFreshToken();
        const token = this.getAuthToken();
        const res = await fetch(url, {
            method: 'POST',
            headers: token ? { Authorization: `Bearer ${token}` } : {},
            body: fd,
        });
        const text = await res.text();
        const body = text ? JSON.parse(text) : null;
        if (!res.ok) throw new Error(body?.error || `Upload failed (${res.status})`);
        return body;
    },
    getLoanChecklist(checklistId) {
        return this.get(`/checklists/loan-checklist/${checklistId}`);
    },
    renameLoanChecklist(checklistId, name) {
        return this.put(`/checklists/loan-checklist/${checklistId}`, { name });
    },
    deleteLoanChecklist(checklistId) {
        return this.delete(`/checklists/loan-checklist/${checklistId}`);
    },
    assignChecklistTemplate(sourceType, sourceItemId, templateId, name) {
        return this.post(`/checklists/loan/${sourceType}/${sourceItemId}/assign`, { template_id: templateId, name });
    },
    addChecklistItem(checklistId, data) {
        return this.post(`/checklists/loan-checklist/${checklistId}/items`, data);
    },
    updateChecklistItem(itemId, data) {
        return this.put(`/checklists/loan-items/${itemId}`, data);
    },
    deleteChecklistItem(itemId) {
        return this.delete(`/checklists/loan-items/${itemId}`);
    },
    addChecklistSubitem(itemId, data) {
        return this.post(`/checklists/loan-items/${itemId}/subitems`, data);
    },
    addChecklistItemNote(itemId, body) {
        return this.post(`/checklists/loan-items/${itemId}/notes`, { body });
    },
    deleteChecklistItemNote(noteId) {
        return this.delete(`/checklists/loan-item-notes/${noteId}`);
    },
    updateChecklistSubitem(subitemId, data) {
        return this.put(`/checklists/loan-subitems/${subitemId}`, data);
    },
    deleteChecklistSubitem(subitemId) {
        return this.delete(`/checklists/loan-subitems/${subitemId}`);
    },
    importLoanChecklist(sourceType, sourceItemId, data) {
        return this.post(`/checklists/loan/${sourceType}/${sourceItemId}/import`, data);
    },
    reorderChecklistItems(sourceType, sourceItemId, items) {
        return this.put(`/checklists/loan/${sourceType}/${sourceItemId}/reorder`, { items });
    },
    exportLoanChecklist(checklistId) {
        return this.get(`/checklists/loan-checklist/${checklistId}/export`);
    },
    getChecklistStatus(sourceType) {
        return this.get(`/checklists/status/${sourceType}`);
    },
};

window.ServerAPI = ServerAPI;

// ── Proactive token refresh when tab regains focus ──
document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
        ServerAPI._ensureFreshToken().catch(() => {});
    }
});

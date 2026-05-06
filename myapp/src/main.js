import { supabase } from "./supabase.js";

console.log("main.js: Script loading...");

// --- State Management ---
let state = {
    user: null,
    applications: [],
    activeTab: 'dashboard',
    isLogin: true,
    authStep: 'login', // 'login', 'signup', 'verify'
    pendingName: '',
    isAddingApp: false,
    loading: false,
    isSubmitting: false,
    submittingStep: null, // 'checking', 'saving'
    isRecoveryMode: false,
    searchQuery: '',
    pendingEmail: '',
    statusFilters: [],
    chatMessages: [
        { role: 'bot', text: "مرحباً! أنا مساعدك الذكي في تقديماتي. اسألني أي شيء عن تقديماتك." }
    ],
    chatLoading: false
};


let isLoadingApplications = false;

// --- Helpers ---
function getUserDisplayName(user) {
    return (
        user?.user_metadata?.full_name ||
        user?.user_metadata?.name ||
        user?.email?.split('@')[0] ||
        'User'
    );
}

function getEmailRedirectUrl() {
    return window.location.origin;
}

function setCurrentUserFromSession(session) {
    if (!session?.user) {
        state.user = null;
        return;
    }

    state.user = {
        id: session.user.id,
        email: session.user.email,
        name: getUserDisplayName(session.user)
    };
}

function isUrl(str) {
    try {
        new URL(str);
        return true;
    } catch (_) {
        return typeof str === "string" && (str.startsWith('http://') || str.startsWith('https://'));
    }
}

function createTimeout(ms, msg) {
    return new Promise((_, reject) =>
        setTimeout(() => reject(new Error(msg)), ms)
    );
}

// --- Initial State ---
async function loadInitialState() {
    try {
        const sessionResult = await Promise.race([
            supabase.auth.getSession(),
            createTimeout(20000, "Session Timeout")
        ]);

        const { data: { session }, error } = sessionResult;

        if (error) {
            console.error("Error loading session:", error);
        }
        if (session && state.authStep !== 'verify' && !state.pendingEmail) {
            setCurrentUserFromSession(session);
        }
    } catch (e) {
        console.error("Critical error in loadInitialState:", e);
    } finally {
        updateUI();
    }
}

// --- Load Applications ---
async function loadApplications() {
    if (!state.user || isLoadingApplications) return;

    isLoadingApplications = true;
    state.loading = true;
  

    const DB_TIMEOUT = 10000;
    const MAX_RETRIES = 1;

    async function performLoad(retryCount = 0) {
        try {
            const queryPromise = supabase
                .from('Application')
                .select(`
                    applicationID,
                    status,
                    dateApplied,
                    Job (
                        title,
                        companyName,
                        description,
                        link,
                        videoURL,
                        isLinkVerified,
                        isVideoVerified
                    )
                `)
                .eq('userID', state.user.id)
                .order('dateApplied', { ascending: false })
                .limit(20);

            const { data, error } = await Promise.race([
                queryPromise,
                createTimeout(DB_TIMEOUT, "Database Timeout (Load)")
            ]);

            if (error) throw error;
            return data || [];
        } catch (err) {
            if (retryCount < MAX_RETRIES) {
                console.warn(`Retrying loadApplications (${retryCount + 1}/${MAX_RETRIES})...`, err);
                await new Promise(resolve => setTimeout(resolve, 1000));
                return performLoad(retryCount + 1);
            }
            throw err;
        }
    }

    try {
        const data = await performLoad();

        state.applications = data.map(app => ({
            id: app.applicationID,
            companyName: app.Job?.companyName || '',
            position: app.Job?.title || '',
            description: app.Job?.description || '',
            status: app.status,
            date: app.dateApplied,
        
            isTrusted:
                app.Job?.isLinkVerified ||
                app.Job?.isVideoVerified || false,
        
            source:
                app.Job?.link ||
                app.Job?.videoURL || ''
        }));
        
    } catch (err) {
        console.error("Critical error loading applications:", err);
    } finally {
        state.loading = false;
        isLoadingApplications = false;
        updateUI();
    }
}

// --- Save Application ---
async function saveApplication(appData, security) {
    if (!state.user) return null;

    const isLink = isUrl(appData.source);
    const DB_TIMEOUT = 30000;
    const MAX_RETRIES = 3;

    async function performInsert(promiseFactory, timeoutMsg, retryCount = 0) {
        try {
            return await Promise.race([
                promiseFactory(),
                createTimeout(DB_TIMEOUT, timeoutMsg)
            ]);
        } catch (err) {
            if (
                retryCount < MAX_RETRIES &&
                (err.message.includes('Timeout') || err.message.includes('fetch'))
            ) {
                console.warn(
                    `Retrying database operation (${retryCount + 1}/${MAX_RETRIES})... Error: ${err.message}`
                );
                await new Promise(resolve => setTimeout(resolve, 3000));
                return performInsert(promiseFactory, timeoutMsg, retryCount + 1);
            }
            throw err;
        }
    }

    try {
        console.log("DB: Checking if job exists...", appData.position, appData.companyName);

        const { data: existingJobs, error: searchError } = await supabase
            .from('Job')
            .select('jobID')
            .eq('title', appData.position)
            .eq('companyName', appData.companyName)
            .limit(1);

        let jobID;

        if (!searchError && existingJobs && existingJobs.length > 0) {
            console.log("DB: Found existing job ID:", existingJobs[0].jobID);
            jobID = existingJobs[0].jobID;
        } else {
            console.log("DB: Job not found, attempting to save new job...");

            const jobPromiseFactory = () => supabase
            .from('Job')
            .insert([{
                title: appData.position,
                companyName: appData.companyName,
                description: appData.description,
                link: isLink ? appData.source : null,
                videoURL: !isLink ? appData.source : null,
                isLinkVerified: isLink ? security.isTrusted : false,
                isVideoVerified: !isLink ? security.isTrusted : false
            }])
            .select();

            const { data: jobData, error: jobError } =
                await performInsert(jobPromiseFactory, "Database Timeout (Job)");

            if (jobError) {
                console.error("Supabase error saving job:", jobError);
                if (jobError.message?.includes('row-level security')) {
                    throw new Error("خطأ في صلاحيات قاعدة البيانات: يرجى تفعيل صلاحية الإضافة (Insert Policy) لجدول Job في Supabase.");
                }
                throw new Error(`Supabase Error (Job): ${jobError.message || JSON.stringify(jobError)}`);
            }

            if (!jobData || jobData.length === 0) {
                throw new Error("Database Error: No data returned after saving job");
            }

            jobID = jobData[0].jobID;
        }

        console.log("DB: Saving application for job ID:", jobID);

        const appPromiseFactory = () => supabase
            .from('Application')
            .insert([{
                userID: state.user.id,
                jobID: jobID,
                status: 'Pending',
                dateApplied: appData.date
            }])
            .select();

        const { data: appResult, error: appError } =
            await performInsert(appPromiseFactory, "Database Timeout (Application)");

        if (appError) {
            console.error("Supabase error saving application:", appError);
            throw new Error(`Supabase Error (Application): ${appError.message || JSON.stringify(appError)}`);
        }

        if (!appResult || appResult.length === 0) {
            throw new Error("Database Error: No data returned after saving application");
        }

        return {
            id: appResult[0].applicationID,
            companyName: appData.companyName,
            position: appData.position,
            description: appData.description,
            status: 'Pending',
            date: appData.date,
            isTrusted: security.isTrusted,
            source: appData.source
        };
    } catch (e) {
        console.error("Database operation failed:", e);
        throw e;
    }
}

// --- Update Status ---
async function updateApplicationStatus(id, status) {
    try {
        const { error } = await supabase
            .from('Application')
            .update({ status })
            .eq('applicationID', id);

        if (error) {
            console.error("Supabase error updating status:", error);
            if (error.message?.includes('row-level security')) {
                console.warn("RLS Error: Ensure you have an UPDATE policy for the Application table.");
            }
        } else {
            console.log("Status updated successfully in database.");
        }
    } catch (e) {
        console.error("Error in updateApplicationStatus:", e);
    }
}
async function deleteApplication(id) {
    try {
        const { error } = await supabase
            .from('Application')
            .delete()
            .eq('applicationID', id);

        if (error) throw error;

        // حذف من الواجهة
        state.applications = state.applications.filter(app => app.id != id);

        updateUI();

    } catch (e) {
        console.error("Delete error:", e);
        const errorEl = document.getElementById('add-app-error');
        if (errorEl) {
            errorEl.innerText = "فشل حذف التقديم";
            errorEl.style.display = "block";
        }
    }
}
async function checkSecurity(application, videoFile = null) {
    try {
        const formData = new FormData();
        formData.append("companyName", application.companyName || "");
        formData.append("position", application.position || "");
        formData.append("source", application.source || "");
        formData.append("description", application.description || "");

        if (videoFile) {
            formData.append("video", videoFile);
        }

        const response = await fetch('/api/check-security', {
            method: 'POST',
            body: formData
        });

        const data = await response.json().catch(() => ({}));

        if (!response.ok) {
            console.error("check-security error details:", data);
            throw new Error(data.detail || `Backend error ${response.status}`);
        }

        return data;
    } catch (e) {
        console.error("Security check failed, falling back:", e.message || e);
        return { isTrusted: false, reason: "تعذر فحص الأمان (السيرفر غير متصل)" };
    }
}
async function chatWithBot(message) {
    try {
        
        const response = await fetch('/api/chat', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                message: message,
                applications: state.applications || [] 
            })
        });
        if (!response.ok) {
            const err = await response.json().catch(() => ({}));
            console.error("Chat backend error:", err);
            throw new Error(err.detail || `Chat error ${response.status}`);
        }
        const data = await response.json().catch(() => ({}));

        if (!response.ok) {
            throw new Error(data.detail || `Chat error ${response.status}`);
        }

        return data.response || "ما وصل رد من السيرفر";
    } catch (e) {
        console.error("Chat failed:", e);
        return "صار خطأ في الاتصال بالمساعد";
    }
}
async function sendResetPasswordEmail(email) {
    try {
        const { error } = await supabase.auth.resetPasswordForEmail(email, {
            redirectTo: window.location.origin
        });

        if (error) throw error;
        return { success: true };
    } catch (e) {
        console.error("Reset password email error:", e);
        return { success: false, message: e.message || "فشل إرسال رابط تغيير كلمة المرور" };
    }
}

async function updateForgottenPassword(newPassword) {
    try {
        const { error } = await supabase.auth.updateUser({
            password: newPassword
        });

        if (error) throw error;
        return { success: true };
    } catch (e) {
        console.error("Update password error:", e);
        return { success: false, message: e.message || "فشل تحديث كلمة المرور" };
    }
}

function showForgotPasswordBox() {
    const authForm = document.getElementById("auth-form");
    const forgotBox = document.getElementById("forgot-password-box");
    const resetBox = document.getElementById("reset-password-box");
    const authError = document.getElementById("auth-error");

    if (authError) {
        authError.style.display = "none";
        authError.innerHTML = "";
    }

    if (authForm) authForm.style.display = "none";
    if (resetBox) resetBox.style.display = "none";
    if (forgotBox) forgotBox.style.display = "block";
}

function showLoginBox() {
    
        const authForm = document.getElementById("auth-form");
        const forgotBox = document.getElementById("forgot-password-box");
        const resetBox = document.getElementById("reset-password-box");
        const authError = document.getElementById("auth-error");
    
        if (authError) {
            authError.style.display = "none";
            authError.innerHTML = "";
        }
    
        if (forgotBox) forgotBox.style.display = "none";
        if (resetBox) resetBox.style.display = "none";
        if (authForm) authForm.style.display = "block";
    
        state.authStep = 'login';
        state.isLogin = true;
        state.isRecoveryMode = false;
        updateUI();
    
}

function showResetPasswordBox() {
 
        const authForm = document.getElementById("auth-form");
        const forgotBox = document.getElementById("forgot-password-box");
        const resetBox = document.getElementById("reset-password-box");
        const authError = document.getElementById("auth-error");
    
        if (authError) {
            authError.style.display = "none";
            authError.innerHTML = "";
        }
    
        if (authForm) authForm.style.display = "none";
        if (forgotBox) forgotBox.style.display = "none";
        if (resetBox) resetBox.style.display = "block";
    
        state.isRecoveryMode = true;
  
}
// --- UI Logic ---
function updateUI() {
    console.log("Updating UI... Current state:", state);

    const globalLoader = document.getElementById('global-loader');
    if (globalLoader && globalLoader.style.display !== 'none') {
        globalLoader.style.opacity = '0';
        setTimeout(() => {
            globalLoader.style.display = 'none';
        }, 300);
    }

    const elements = {
        authPage: document.getElementById('auth-page'),
        mainLayout: document.getElementById('main-layout'),
        nameField: document.getElementById('name-field'),
        authSubmitBtn: document.getElementById('auth-submit-btn'),
        forgotpassword: document.getElementById('toggle-forgotpassword-btn'),
        toggleAuthBtn: document.getElementById('toggle-auth-btn'),
        otpField: document.getElementById('otp-field'),
        passwordField: document.getElementById('password-field'),
        userDisplayName: document.getElementById('user-display-name'),
        userDisplayEmail: document.getElementById('user-display-email'),
        pageTitle: document.getElementById('page-title'),
        addAppModal: document.getElementById('add-app-modal'),
        addAppSubmitBtn: document.getElementById('add-app-submit-btn'),
        addAppError: document.getElementById('add-app-error')
    };

    if (!elements.authPage || !elements.mainLayout) {
        console.error("Critical UI elements missing!");
        return;
    }
    if (state.isRecoveryMode) {
        elements.authPage.style.display = 'flex';
        elements.mainLayout.style.display = 'none';
    
        const authForm = document.getElementById("auth-form");
        const forgotBox = document.getElementById("forgot-password-box");
        const resetBox = document.getElementById("reset-password-box");
    
        if (authForm) authForm.style.display = 'none';
        if (forgotBox) forgotBox.style.display = 'none';
        if (resetBox) resetBox.style.display = 'block';
    
        if (typeof lucide !== 'undefined') {
            lucide.createIcons();
        }
    
        return; 
    }
    if (!state.user) {
        elements.authPage.style.display = 'flex';
        elements.mainLayout.style.display = 'none';

        const authEmail = document.getElementById('auth-email');
        if (authEmail) authEmail.readOnly = false;

        if (elements.authSubmitBtn) {
            elements.authSubmitBtn.disabled = state.loading && !state.isAddingApp;
            if (state.loading) {
                elements.authSubmitBtn.innerText = 'جاري المعالجة...';
            } else if (state.authStep === 'verify') {
                elements.authSubmitBtn.innerText = 'تفعيل الحساب';
            } else {
                elements.authSubmitBtn.innerText = state.isLogin ? 'تسجيل الدخول' : 'إنشاء حساب';
            }
        }

        if (elements.otpField) {
            elements.otpField.style.display = state.authStep === 'verify' ? 'block' : 'none';
        }
        if (state.authStep === 'verify') {
            const authEmail = document.getElementById('auth-email');
            if (authEmail) {
                authEmail.value = state.pendingEmail || authEmail.value;
                authEmail.readOnly = true;
            }
        }

        if (elements.passwordField) {
            elements.passwordField.style.display = state.authStep === 'verify' ? 'none' : 'block';
        }

        if (elements.toggleAuthBtn) {
            if (state.authStep === 'verify') {
                elements.toggleAuthBtn.textContent = "الرجوع لتسجيل الدخول";
            } else {
                elements.toggleAuthBtn.textContent = state.isLogin
                    ? "ليس لديك حساب؟ سجل الآن"
                    : "لديك حساب بالفعل؟ سجل دخولك";
            }

            elements.toggleAuthBtn.onclick = (e) => {
                e.preventDefault();
            
                const authForm = document.getElementById("auth-form");
                const forgotBox = document.getElementById("forgot-password-box");
                const resetBox = document.getElementById("reset-password-box");
                const errorEl = document.getElementById('auth-error');
            
                if (forgotBox) forgotBox.style.display = 'none';
                if (resetBox) resetBox.style.display = 'none';
                if (authForm) authForm.style.display = 'block';
            
                state.isRecoveryMode = false;
                state.pendingEmail = '';
            
                if (state.authStep === 'verify') {
                    state.authStep = 'login';
                    state.isLogin = true;
                } else {
                    state.isLogin = !state.isLogin;
                    state.authStep = 'login';
                }
            
                if (errorEl) {
                    errorEl.style.display = 'none';
                    errorEl.innerHTML = '';
                }
            
                updateUI();
            };
        }

        if (elements.nameField) {
            elements.nameField.style.display =
                (!state.isLogin && state.authStep !== 'verify') ? 'block' : 'none';
        }
    } else {
        elements.authPage.style.display = 'none';
        elements.mainLayout.style.display = 'flex';

        if (elements.userDisplayName) elements.userDisplayName.innerText = state.user.name;
        if (elements.userDisplayEmail) elements.userDisplayEmail.innerText = state.user.email;

        ['dashboard', 'applications', 'chat'].forEach(v => {
            const view = document.getElementById(`${v}-view`);
            if (view) view.style.display = state.activeTab === v ? 'block' : 'none';
        });

        document.querySelectorAll('.tab-btn').forEach(btn => {
            btn.classList.toggle('active', btn.dataset.tab === state.activeTab);
        });

        const titles = {
            dashboard: 'لوحة التحكم',
            applications: 'التقديمات',
            chat: 'المساعد الذكي'
        };

        if (elements.pageTitle) elements.pageTitle.innerText = titles[state.activeTab];

        if (state.activeTab === 'dashboard') {
            const total = document.getElementById('stat-total');
            const trusted = document.getElementById('stat-trusted');
            const untrusted = document.getElementById('stat-untrusted');

            if (state.loading) {
                if (total) total.innerText = '...';
                if (trusted) trusted.innerText = '...';
                if (untrusted) untrusted.innerText = '...';
            } else {
                if (total) total.innerText = state.applications.length;
                if (trusted) trusted.innerText = state.applications.filter(a => a.isTrusted).length;
                if (untrusted) untrusted.innerText = state.applications.filter(a => !a.isTrusted).length;
            }
        }

        if (state.activeTab === 'applications') renderApplicationsList();
        if (state.activeTab === 'chat') renderChatMessages();
    }

    if (elements.addAppModal) {
        elements.addAppModal.style.display = state.isAddingApp ? 'flex' : 'none';
    }

    if (elements.addAppSubmitBtn) {
        if (state.isSubmitting) {
            elements.addAppSubmitBtn.innerText =
                state.submittingStep === 'saving' ? 'جاري الحفظ...' : 'جاري فحص الأمان...';
        } else {
            elements.addAppSubmitBtn.innerText = 'رفع التقديم';
        }
        elements.addAppSubmitBtn.disabled = state.isSubmitting;
    }

    if (typeof lucide !== 'undefined' && lucide.createIcons) {
        lucide.createIcons();
    }
}

function renderApplicationsList() {
    const list = document.getElementById('apps-list');
    if (!list) return;
    const filteredApplications = state.applications.filter(app => {
        const q = state.searchQuery.trim().toLowerCase();
        const matchesSearch =
            !q ||
            (app.companyName || '').toLowerCase().includes(q) ||
            (app.position || '').toLowerCase().includes(q);
    
            const matchesStatus =
            state.statusFilters.length === 0 ||
            state.statusFilters.includes(app.status);
    
            return matchesSearch && matchesStatus;
    });
    if (state.loading) {
        list.innerHTML = `
            <div style="grid-column: span 2; display: flex; flex-direction: column; align-items: center; justify-content: center; padding: 4rem 0; gap: 1rem;">
                <div class="spinner" style="width: 2.5rem; height: 2.5rem; border: 3px solid #f1f5f9; border-top-color: var(--primary); border-radius: 50%; animation: spin 1s linear infinite;"></div>
                <p style="color: var(--text-muted); font-size: 0.875rem; font-weight: 500;">جاري تحميل التقديمات...</p>
            </div>
        `;
        return;
    }

    if (filteredApplications.length === 0) {
        list.innerHTML = '<p class="text-muted" style="text-align: center; grid-column: span 2; padding: 3rem 0;">لا توجد تقديمات بعد.</p>';
        return;
    }
    list.innerHTML = filteredApplications.map(app => {
        const hasLink = app.isTrusted && isUrl(app.source);
    
        return `
            <div class="app-card">
    
                <div style="display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 1rem;">
                    <div>
                        <h4 class="font-bold" style="font-size: 1.125rem;">${app.companyName}</h4>
                        <p style="color: #1e3a8a; font-size: 0.8125rem; font-weight: 600;">${app.position}</p>
                    </div>
    
                    <div style="display: flex; flex-direction: column; align-items: flex-end; gap: 0.5rem;">
                        <div style="display: flex; align-items: center; gap: 0.5rem;">
                            <div class="badge ${app.isTrusted ? 'badge-trusted' : 'badge-untrusted'}">
                                <i data-lucide="${app.isTrusted ? 'shield-check' : 'shield-alert'}"></i>
                                ${app.isTrusted ? 'موثوق' : 'غير موثوق'}
                            </div>
    
                            ${hasLink ? `
                                <a href="${app.source}" target="_blank" class="btn" style="background: transparent; border:none;">
                                    <i data-lucide="external-link"></i>
                                </a>
                            ` : ''}
                        </div>
    
                        <p style="font-size: 0.75rem;">${app.date}</p>
                    </div>
                </div>
    
                <p style="margin-bottom: 1rem;">${app.description}</p>
    
               
                <div style="padding-top: 1rem; border-top: 1px solid #eee;">
                    
                    <div style="display: flex; align-items: center; gap: 0.5rem;">
    
                      
                        <div style="display: flex; flex-wrap: wrap; gap: 0.5rem; flex:1;">
                            ${['Pending', 'Interview', 'Accepted', 'Rejected'].map(val => {
                                const labelMap = {
                                    Pending: 'قيد المراجعة',
                                    Interview: 'مقابلة',
                                    Accepted: 'مقبول',
                                    Rejected: 'مرفوض'
                                };
    
                                return `
                                  <button
                                        data-id="${app.id}"
                                        data-status="${val}"
                                        class="btn status-update-btn"
                                        style="
                                            padding: 0.375rem 0.75rem;
                                            font-size: 0.6875rem;
                                            border: 1px solid ${app.status === val ? 'transparent' : '#e2e8f0'};
                                            ${app.status === val ? getStatusStyle(val) : 'background: white; color: #64748b;'}
                                        "
                                    >
                                        ${labelMap[val]}
                                    </button>
                                `;
                            }).join('')}
                        </div>
    
                       
                        <button
                            class="delete-app-btn"
                            data-id="${app.id}"
                            style="
                                background: transparent;
                                border: none;
                                color: red;
                                cursor: pointer;
                            "
                        >
                            <i data-lucide="trash-2"></i>
                        </button>
    
                    </div>
    
                </div>
            </div>
        `;
    }).join('');
    if (window.lucide) {
        window.lucide.createIcons();
    }
   
document.querySelectorAll('.status-update-btn').forEach(btn => {
    btn.onclick = async () => {
        const { id, status } = btn.dataset;

        state.applications = state.applications.map(a =>
            a.id == id ? { ...a, status } : a
        );

        updateUI();
        await updateApplicationStatus(id, status);
    };
});

// حذف
document.querySelectorAll('.delete-app-btn').forEach(btn => {
    btn.onclick = async () => {
        const id = btn.dataset.id;

        const errorEl = document.getElementById('add-app-error');
        if (errorEl) {
            errorEl.innerText = "تم حذف التقديم";
            errorEl.style.display = "block";
            errorEl.style.color = "#10b981";
        }

        await deleteApplication(id);
    };
});
}

function renderChatMessages() {
    const container = document.getElementById('chat-messages-container');
    if (!container) return;

    container.innerHTML = state.chatMessages.map(msg => `
        <div class="message-row ${msg.role === 'user' ? 'user' : 'bot'}">
            <div class="message-bubble">${msg.text}</div>
        </div>
    `).join('');

    container.scrollTop = container.scrollHeight;
}

function getStatusStyle(status) {
    if (status === 'Accepted') return "background: #10b981; color: white;";
    if (status === 'Rejected') return "background: #f43f5e; color: white;";
    if (status === 'Interview') return "background: #2563eb; color: white;";
    return "background: #1e293b; color: white;";
}

// --- Initialization ---
async function testSupabaseConnection() {
    try {
        console.log("DB: Testing connection...");
        const { error } = await Promise.race([
            supabase.from('Job').select('count', { count: 'exact', head: true }),
            createTimeout(20000, "Connection Timeout")
        ]);

        if (error) {
            console.warn("Supabase connection test failed:", error.message);
        } else {
            console.log("Supabase connection successful.");
        }
    } catch (e) {
        console.error("Supabase connection test error:", e);
    }
}

// --- Event Listeners ---
document.addEventListener('DOMContentLoaded', async () => {
    const forgotPasswordBtn = document.getElementById("toggle-forgotpassword-btn");
    const applicationsSearch = document.getElementById('applications-search');
if (applicationsSearch) {
    applicationsSearch.oninput = (e) => {
        state.searchQuery = e.target.value || '';
        renderApplicationsList();
    };
}
const filterBtn = document.getElementById("filter-toggle-btn");
const filterMenu = document.getElementById("status-filter-menu");
const checkboxes = document.querySelectorAll(".status-filter");

if (filterBtn) {
    filterBtn.onclick = () => {
        filterMenu.style.display =
            filterMenu.style.display === "block" ? "none" : "block";
    };
}

checkboxes.forEach(cb => {
    cb.onchange = () => {
        state.statusFilters = Array.from(checkboxes)
            .filter(c => c.checked)
            .map(c => c.value);

        renderApplicationsList();
    };
});
const sendResetBtn = document.getElementById("send-reset-btn");
const backToLoginBtn = document.getElementById("back-to-login-btn");
const updatePasswordBtn = document.getElementById("update-password-btn");
const backLoginAfterResetBtn = document.getElementById("back-login-after-reset-btn");

if (forgotPasswordBtn) {
    forgotPasswordBtn.onclick = () => {
        const authEmail = document.getElementById("auth-email");
        const forgotEmail = document.getElementById("forgot-email");

        if (authEmail && forgotEmail) {
            forgotEmail.value = authEmail.value.trim();
        }

        showForgotPasswordBox();
    };
}
if (backToLoginBtn) {
    backToLoginBtn.onclick = () => {
        showLoginBox();
    };
}

if (backLoginAfterResetBtn) {
    backLoginAfterResetBtn.onclick = () => {
        showLoginBox();
    };
}

if (sendResetBtn) {
    sendResetBtn.onclick = async () => {
        const email = document.getElementById("forgot-email").value.trim();
        const messageEl = document.getElementById("forgot-password-message");

        if (messageEl) {
            messageEl.style.display = "none";
            messageEl.innerHTML = "";
        }

        if (!email) {
            if (messageEl) {
                messageEl.innerText = "يرجى إدخال البريد الإلكتروني أولًا.";
                messageEl.style.display = "block";
                messageEl.style.color = "#ef4444";
            }
            return;
        }

        sendResetBtn.innerText = "جاري الإرسال...";
        sendResetBtn.disabled = true;

        const res = await sendResetPasswordEmail(email);

        if (messageEl) {
            messageEl.style.display = "block";

            if (res.success) {
                messageEl.innerText = "تم إرسال رابط إعادة تعيين كلمة المرور إلى بريدك الإلكتروني.";
                messageEl.style.color = "#10b981";
            } else {
                messageEl.innerText = res.message || "فشل إرسال رابط إعادة التعيين.";
                messageEl.style.color = "#ef4444";
            }
        }

        sendResetBtn.innerText = "إرسال رابط تغيير كلمة المرور";
        sendResetBtn.disabled = false;
    };
}
if (updatePasswordBtn) {
    updatePasswordBtn.onclick = async () => {
        const newPassword = document.getElementById("new-password").value.trim();
        const confirmPassword = document.getElementById("confirm-new-password").value.trim();
        const messageEl = document.getElementById("reset-password-message");

        if (messageEl) {
            messageEl.style.display = "none";
            messageEl.innerHTML = "";
        }

        if (!newPassword || newPassword.length < 6) {
            if (messageEl) {
                messageEl.innerText = "كلمة المرور يجب أن تكون 6 أحرف على الأقل.";
                messageEl.style.display = "block";
                messageEl.style.color = "#ef4444";
            }
            return;
        }

        if (newPassword !== confirmPassword) {
            if (messageEl) {
                messageEl.innerText = "كلمة المرور غير متطابقة. تأكدي من كتابتها مرتين بنفس الشكل.";
                messageEl.style.display = "block";
                messageEl.style.color = "#ef4444";
            }
            return;
        }

        updatePasswordBtn.disabled = true;
        updatePasswordBtn.innerText = "جاري التحديث...";

        const res = await updateForgottenPassword(newPassword);

        if (res.success) {
            if (messageEl) {
                messageEl.innerText = "تم تحديث كلمة المرور بنجاح. يمكنك الآن تسجيل الدخول.";
                messageEl.style.display = "block";
                messageEl.style.color = "#10b981";
            }

            document.getElementById("new-password").value = "";
            document.getElementById("confirm-new-password").value = "";

            setTimeout(() => {
                state.isRecoveryMode = false;
                window.history.replaceState({}, document.title, window.location.pathname);
                showLoginBox();
            }, 1500);
        } else {
            if (messageEl) {
                messageEl.innerText = res.message || "فشل تحديث كلمة المرور.";
                messageEl.style.display = "block";
                messageEl.style.color = "#ef4444";
            }
        }

        updatePasswordBtn.disabled = false;
        updatePasswordBtn.innerText = "تحديث كلمة المرور";
    };
}
if (window.location.hash.includes("type=recovery")) {
    state.isRecoveryMode = true;
    showResetPasswordBox();
    updateUI();
}
    console.log("DOM Content Loaded. Initializing app...");
    await testSupabaseConnection();

    supabase.auth.onAuthStateChange(async (event, session) => {
        console.log("Auth state changed:", event);
    
       if (state.authStep === 'verify') {
            updateUI();
            return;
        }
    
       if (event === "SIGNED_IN" && !state.isLogin) {
            console.log("Ignoring auto login after signup");
            return;
        }
        if (session?.user && event === "USER_UPDATED") {
            setCurrentUserFromSession(session);
            updateUI();
            return;
        }
    
    
        if (session?.user) {
            setCurrentUserFromSession(session);
            await loadApplications();
        } else if (event === 'SIGNED_OUT') {
            state.user = null;
            state.activeTab = 'dashboard';
        }
        const openProfileBtn = document.getElementById("open-profile-btn");
        const profileModal = document.getElementById("profile-modal");
        const closeProfileBtn = document.getElementById("close-profile-btn");
        const saveProfileBtn = document.getElementById("save-profile-btn");

        if (openProfileBtn) {
            openProfileBtn.onclick = () => {
                profileModal.style.display = "flex";

                // تعبئة البيانات
                document.getElementById("profile-name-input").value = state.user?.name || "";
                document.getElementById("profile-email-input").value = state.user?.email || "";

                if (window.lucide) window.lucide.createIcons();
            };
        }

        if (closeProfileBtn) {
            closeProfileBtn.onclick = () => {
                profileModal.style.display = "none";
            };
        }
        if (saveProfileBtn) {
            saveProfileBtn.onclick = async () => {
                const nameInput = document.getElementById("profile-name-input");
                const messageEl = document.getElementById("profile-message");
                const profileModal = document.getElementById("profile-modal");
                const newName = nameInput.value.trim();
        
                if (!newName) {
                    messageEl.innerText = "يرجى إدخال الاسم.";
                    messageEl.style.display = "block";
                    messageEl.style.color = "#ef4444";
                    return;
                }
        
                saveProfileBtn.disabled = true;
                saveProfileBtn.innerText = "جاري التحديث...";
        
                try {
                    const { data, error } = await supabase.auth.updateUser({
                        data: { full_name: newName }
                    });
        
                    if (error) throw error;
        
                    state.user.name = newName;
        
                    const userDisplayName = document.getElementById("user-display-name");
                    if (userDisplayName) userDisplayName.innerText = newName;
        
                    messageEl.innerText = "تم تحديث الاسم بنجاح.";
                    messageEl.style.display = "block";
                    messageEl.style.color = "#10b981";
        
                    setTimeout(() => {
                        profileModal.style.display = "none";
                        messageEl.style.display = "none";
                    }, 1200);
        
                } catch (err) {
                    console.error("Profile update error:", err);
                    messageEl.innerText = "فشل تحديث الاسم.";
                    messageEl.style.display = "block";
                    messageEl.style.color = "#ef4444";
                } finally {
                    saveProfileBtn.disabled = false;
                    saveProfileBtn.innerText = "تحديث";
                }
            };
        }
        
      
        updateUI();
    }); 
    const authForm = document.getElementById('auth-form');
    if (authForm) {
        authForm.onsubmit = async (e) => {
            e.preventDefault();

            const errorEl = document.getElementById('auth-error');
            if (errorEl) {
                errorEl.style.display = 'none';
                errorEl.innerHTML = '';
                errorEl.style.color = '#ef4444';
            }

            state.loading = true;
            updateUI();
            console.log("AUTH: submit started");

            try {
                const formData = new FormData(e.target);
                const email = String(formData.get('email') || '').trim();
                const password = String(formData.get('password') || '');
                const name = String(formData.get('name') || '').trim();
                const otp = String(formData.get('otp') || '').trim();

                console.log("AUTH: form data read", { email, isLogin: state.isLogin, step: state.authStep });

                if (!email) throw new Error("يرجى إدخال البريد الإلكتروني.");

                if (state.authStep === 'verify') {
                    if (!otp) throw new Error("يرجى إدخال رمز التحقق.");

                    console.log("AUTH: trying verifyOtp", { email, otp });

                    const { data, error } = await supabase.auth.verifyOtp({
                        email,
                        token: otp,
                        type: 'email'
                    });

                    if (error) throw error;

                    console.log("AUTH: verifyOtp success", { data });

                    if (data?.session) {
                        if (state.pendingName) {
                            await supabase.auth.updateUser({
                                data: { full_name: state.pendingName }
                            });
                        }

                        setCurrentUserFromSession(data.session);
                        await loadApplications();
                        state.authStep = 'login';
                        state.pendingName = '';
                        state.pendingEmail= '';
                    } else {
                        state.authStep = 'login';
                        state.isLogin = true;

                        if (errorEl) {
                            errorEl.innerText = "تم تفعيل الحساب بنجاح! يمكنك الآن تسجيل الدخول.";
                            errorEl.style.display = 'block';
                            errorEl.style.color = '#10b981';
                        }
                    }
                    return;
                }

                if (!state.isLogin && (!password || password.length < 6)) {
                    throw new Error("يجب أن تتكون كلمة المرور من 6 أحرف على الأقل.");
                }

                if (state.isLogin) {
                    console.log("AUTH: sending OTP");
                
                    const { data, error } = await supabase.auth.signInWithOtp({
                        email
                    });
                
                    console.log("AUTH: OTP response", { data, error });
                
                    if (error) throw error;
                
                    state.pendingEmail = email;
                    state.authStep = 'verify';
                    state.isLogin = false;
                    state.user = null;
                
                    if (errorEl) {
                        errorEl.innerText = "تم إرسال رمز التحقق إلى بريدك الإلكتروني.";
                        errorEl.style.display = "block";
                        errorEl.style.color = "#10b981";
                    }
                
                    updateUI();
                } else {
                    console.log("AUTH: trying signUp");
                    const { data, error } = await supabase.auth.signUp({
                        email,
                        password,
                        options: {
                            data: { full_name: state.pendingName }
                        }
                    });
                    
                    if (error) throw error;
                    state.user = null;
                    state.authStep = 'login';
                    state.isLogin = true;
                    state.pendingEmail = '';
                    
                    if (errorEl) {
                        errorEl.innerText = "تم إنشاء الحساب بنجاح. سجلي الدخول الآن.";
                        errorEl.style.display = "block";
                        errorEl.style.color = "#10b981";
                    }
                    
                    updateUI();


                    // e.target.reset();
                    // state.isLogin = true;
                }
            }  catch (error) {
                console.error("AUTH ERROR FULL:", error);
            
                const message = error?.message || "";
            
                if (message.toLowerCase().includes("email not confirmed")) {
                    state.pendingEmail = email;
                    state.authStep = "verify";
                    state.isLogin = false;
                    state.user = null;
                    updateUI();
                    return;
                }
            
                if (errorEl) {
                    errorEl.innerText = "البريد أو كلمة المرور غير صحيحة.";
                    errorEl.style.display = "block";
                    errorEl.style.color = "#ef4444";
                }
                if (error.message.toLowerCase().includes("rate limit")) {
                    errorEl.innerText = "الرجاء الانتظار قليلاً قبل إعادةالمحاولة";
                    errorEl.style.display = "block";
                    return;
                }
                
                errorEl.innerText = error.message;
                errorEl.style.display = "block";
            } finally {
                console.log("AUTH: finally reached");
                state.loading = false;
                updateUI();
            }
        };
    }

    document.querySelectorAll('.logout-btn').forEach(btn => {
        btn.onclick = async () => {
            await supabase.auth.signOut();
            state.user = null;
            state.activeTab = 'dashboard';
            updateUI();
        };
    });

    document.querySelectorAll('.tab-btn').forEach(btn => {
        btn.onclick = () => {
            if (btn.dataset.tab) {
                state.activeTab = btn.dataset.tab;
                updateUI();
            }
        };
    });

    const openModalBtn = document.getElementById('open-modal-btn');
    if (openModalBtn) {
        openModalBtn.onclick = () => {
            state.isAddingApp = true;
            updateUI();
        };
    }

    const closeModalBtn = document.getElementById('close-modal-btn');
    if (closeModalBtn) {
        closeModalBtn.onclick = () => {
            state.isAddingApp = false;
            updateUI();
        };
    }

    const addAppForm = document.getElementById('add-app-form');
    if (addAppForm) {
        addAppForm.onsubmit = async (e) => {
            e.preventDefault();
    
            const formData = new FormData(e.target);
            state.isSubmitting = true;
            state.submittingStep = 'checking';
            updateUI();
    
            try {
                const errorEl = document.getElementById('add-app-error');
                if (errorEl) errorEl.style.display = 'none';
    
                const type = formData.get('sourceType');
                const link = formData.get('sourceLink');
                const videoFile = formData.get('sourceVideo');
    
                const appData = {
                    companyName: formData.get('companyName'),
                    position: formData.get('position'),
                    date: formData.get('date'),
                    description: formData.get('description'),
                    source: type === "video" ? "" : link
                };
    
                console.log("Adding app... Checking security for:", appData.companyName);
    
                const security = await checkSecurity(
                    appData,
                    type === "video" ? videoFile : null
                );
    
                console.log("Security check result:", security);
    
                state.submittingStep = 'saving';
                updateUI();
    
                const savedApp = await saveApplication(appData, security);
    
                if (savedApp) {
                    state.applications.unshift(savedApp);
                    state.isAddingApp = false;
                    e.target.reset();
                } else {
                    if (errorEl) {
                        errorEl.innerText = "عذراً، فشل حفظ التقديم. يرجى المحاولة مرة أخرى.";
                        errorEl.style.display = 'block';
                    }
                }
            } catch (err) {
                console.error("Error adding application:", err);
                const errorEl = document.getElementById('add-app-error');
                if (errorEl) {
                    errorEl.innerText = "حدث خطأ أثناء إضافة التقديم: " + err.message;
                    errorEl.style.display = 'block';
                }
            } finally {
                state.isSubmitting = false;
                state.submittingStep = null;
                updateUI();
            }
        };
    }

    const chatForm = document.getElementById('chat-form');
    if (chatForm) {
        chatForm.onsubmit = async (e) => {
            e.preventDefault();

            const input = e.target.elements.chatInput;
            const query = input.value.trim();
            if (!query) return;

            state.chatMessages.push({ role: 'user', text: query });
            input.value = '';
            renderChatMessages();

            const response = await chatWithBot(query);//////////////////////////////////////////////
            state.chatMessages.push({ role: 'bot', text: response });
            renderChatMessages();
        };
    }

    updateUI();

    setTimeout(() => {
        const forceBtn = document.getElementById('force-open-btn');
        const loader = document.getElementById('global-loader');
        if (forceBtn && loader && loader.style.display !== 'none') {
            forceBtn.style.display = 'inline-flex';
            forceBtn.onclick = () => updateUI();
        }
    }, 10000);

    if (window.lucide) {
        window.lucide.createIcons();
    }

    try {
        await loadInitialState();
    } catch (e) {
        console.error("Failed to load initial state:", e);
        updateUI();
    }
});
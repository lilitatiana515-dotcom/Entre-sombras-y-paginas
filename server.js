const express = require('express');
const fs = require('node:fs/promises');
const crypto = require('node:crypto');
const path = require('path');
require('dotenv').config();
const {
    SESSION_DURATION_MS,
    createAuthStore,
    createSessionToken,
    esContrasenaSegura,
    hashPassword,
    hashSessionToken,
    verifyPassword
} = require('./auth');
const {
    MFA_ISSUER,
    createRecoveryCodes,
    createTotpSecret,
    decryptSecret,
    encryptSecret,
    hashRecoveryCode,
    isMfaConfigured,
    verifyTotp
} = require('./mfa');
const {
    createLocalExplanation,
    isValidRecommendationInput,
    rankBooksWithTensorflow
} = require('./recommendation-engine');

const app = express();
const COOKIE_NAME = 'entre_sombras_session';
// Render termina TLS en su proxy y envía la IP del visitante en X-Forwarded-For.
// Confiar en un salto permite distinguir visitantes y emitir cookies seguras.
app.set('trust proxy', process.env.NODE_ENV === 'production' ? 1 : false);
const authDatabasePath = process.env.AUTH_DATABASE_PATH
    ? path.resolve(__dirname, process.env.AUTH_DATABASE_PATH)
    : path.join(__dirname, 'database.db');
const authStore = createAuthStore(authDatabasePath);
app.use(express.json({ limit: '16kb' }));

app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    next();
});

const intentosPorRuta = new Map();
function limitarIntentos(req, res, siguientes) {
    if (process.env.NODE_ENV === 'test') return siguientes();
    const ruta = req.path;
    const ahora = Date.now();
    const esRegistro = ruta.includes('register');
    const esSolicitudRestablecimiento = ruta.endsWith('/forgot-password');
    const esConfiguracionMfaCorreo = ruta.includes('/mfa/email/');
    const esDesafioMfa = ruta.endsWith('/mfa/login');
    const esRestablecimiento = ruta.endsWith('/reset-password');
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const identidad = typeof req.body?.email === 'string'
        ? `email:${req.body.email.trim().toLowerCase()}`
        : typeof req.body?.challengeToken === 'string'
            ? `desafio:${req.body.challengeToken}`
            : typeof req.body?.token === 'string'
                ? `restablecimiento:${req.body.token}`
                : hashSessionToken(getSessionToken(req))
                    ? `sesion:${hashSessionToken(getSessionToken(req))}`
                    : 'anonima';
    const identidadHash = crypto.createHash('sha256').update(identidad).digest('hex').slice(0, 20);
    const politica = esRegistro
        ? { identidad: 10, ip: 100, ventana: 60 * 60 * 1000 }
        : esSolicitudRestablecimiento
            ? { identidad: 5, ip: 60, ventana: 15 * 60 * 1000 }
            : esConfiguracionMfaCorreo
                ? { identidad: 8, ip: 60, ventana: 15 * 60 * 1000 }
                : esDesafioMfa
                    ? { identidad: 10, ip: 120, ventana: 15 * 60 * 1000 }
                    : esRestablecimiento
                        ? { identidad: 10, ip: 120, ventana: 15 * 60 * 1000 }
                        : { identidad: 10, ip: 120, ventana: 15 * 60 * 1000 };
    const contadores = [
        { clave: `ip:${ip}:${ruta}`, limite: politica.ip, tipo: 'ip' },
        { clave: `identidad:${ip}:${ruta}:${identidadHash}`, limite: politica.identidad, tipo: 'identidad' }
    ];
    for (const [claveGuardada, intentoGuardado] of intentosPorRuta) {
        if (intentoGuardado.reiniciaEn <= ahora && intentoGuardado.pendientes === 0) {
            intentosPorRuta.delete(claveGuardada);
        }
    }
    for (const contador of contadores) {
        let intento = intentosPorRuta.get(contador.clave);
        if (!intento || intento.reiniciaEn <= ahora) {
            intento = { cantidad: 0, pendientes: 0, reiniciaEn: ahora + politica.ventana };
            intentosPorRuta.set(contador.clave, intento);
        }
        contador.intento = intento;
    }
    const bloqueados = contadores.filter(contador =>
        contador.intento.cantidad + contador.intento.pendientes >= contador.limite
    );
    if (bloqueados.length) {
        const reinicioMasTardio = Math.max(...bloqueados.map(contador => contador.intento.reiniciaEn));
        res.setHeader('Retry-After', String(Math.max(1, Math.ceil((reinicioMasTardio - ahora) / 1000))));
        return res.status(429).json({
            error: 'Se alcanzó el límite temporal de solicitudes. Espera un momento y vuelve a intentarlo.'
        });
    }
    contadores.forEach(contador => { contador.intento.pendientes += 1; });
    res.once('finish', () => {
        const cuentaSiempre = esSolicitudRestablecimiento || esConfiguracionMfaCorreo;
        const fueIntentoFallido = [401, 403, 409].includes(res.statusCode) ||
            (res.statusCode === 400 && (esDesafioMfa || esRestablecimiento));
        const fueAccesoExitoso = res.statusCode >= 200 && res.statusCode < 300;
        for (const contador of contadores) {
            const intentoActual = intentosPorRuta.get(contador.clave);
            if (!intentoActual) continue;
            intentoActual.pendientes = Math.max(0, intentoActual.pendientes - 1);
            if (cuentaSiempre || fueIntentoFallido) intentoActual.cantidad += 1;
            else if (fueAccesoExitoso && contador.tipo === 'identidad') intentoActual.cantidad = 0;
            if (intentoActual.cantidad === 0 && intentoActual.pendientes === 0) {
                intentosPorRuta.delete(contador.clave);
            }
        }
    });
    return siguientes();
}

const privateDatabaseFiles = new Set([
    authDatabasePath,
    `${authDatabasePath}-shm`,
    `${authDatabasePath}-wal`,
    `${authDatabasePath}-journal`
].map(filePath => process.platform === 'win32' ? filePath.toLowerCase() : filePath));
app.use((req, res, next) => {
    let requestedPath;
    try {
        requestedPath = path.resolve(__dirname, `.${decodeURIComponent(req.path)}`);
    } catch {
        return res.status(400).end();
    }
    const privatePath = process.platform === 'win32' ? requestedPath.toLowerCase() : requestedPath;
    if (privateDatabaseFiles.has(privatePath)) return res.sendStatus(404);
    next();
});

// Servir archivos estáticos (CSS, JS, imágenes de tu proyecto)
app.use(express.static(path.join(__dirname)));

// Ruta raíz para abrir tu index.html automáticamente
app.get('/', (req, res) => {
    res.sendFile(path.join(__dirname, 'index.html'));
});

app.get('/api/libros', async (req, res) => {
    try {
        return res.json(await authStore.getCatalog());
    } catch (error) {
        console.error('Error consultando libros en SQLite:', error.message);
        return res.status(500).json({ error: 'Error al consultar los libros del servidor.' });
    }
});

function validarLibroAdministracion(libro) {
    if (!libro || typeof libro !== 'object') return 'Los datos del libro no son válidos.';
    if (typeof libro.titulo !== 'string' || !libro.titulo.trim()) return 'El título es obligatorio.';
    if (typeof libro.autor !== 'string' || !libro.autor.trim()) return 'El autor es obligatorio.';
    if (typeof libro.genero !== 'string' || !libro.genero.trim()) return 'El género es obligatorio.';
    if (!Number.isFinite(Number(libro.intensidad)) ||
        Number(libro.intensidad) < 1 ||
        Number(libro.intensidad) > 5) {
        return 'La intensidad debe estar entre 1 y 5.';
    }
    return null;
}

app.get('/api/admin/catalogo', async (req, res) => {
    try {
        const usuario = await requiereRol(req, res, ['editor', 'administrador']);
        if (!usuario) return;
        const catalogo = await authStore.getCatalog();
        return res.json({ libros: catalogo });
    } catch (error) {
        console.error('Error consultando el catálogo administrativo:', error.message);
        return res.status(500).json({ error: 'No se pudo cargar el catálogo.' });
    }
});

app.post('/api/admin/catalogo', async (req, res) => {
    try {
        const usuario = await requiereRol(req, res, ['editor', 'administrador']);
        if (!usuario) return;
        const datos = { ...req.body };
        delete datos.id;
        datos.intensidad = Number(datos.intensidad);
        const errorValidacion = validarLibroAdministracion(datos);
        if (errorValidacion) return res.status(400).json({ error: errorValidacion });

        const libro = {
            titulo: datos.titulo.trim(),
            autor: datos.autor.trim(),
            genero: datos.genero.trim(),
            intensidad: datos.intensidad,
            anio: datos.anio || '',
            sinopsis: datos.sinopsis || '',
            tropes: datos.tropes || [],
            animo: datos.animo || '',
            efecto: datos.efecto || '',
            ritmo: datos.ritmo || '',
            advertencias: datos.advertencias || ''
        };
        const libroGuardado = await authStore.createCatalogBook(libro);
        return res.status(201).json({ libro: libroGuardado });
    } catch (error) {
        console.error('Error agregando un libro:', error.message);
        return res.status(500).json({ error: 'No se pudo agregar el libro.' });
    }
});

app.put('/api/admin/catalogo/:libroId', async (req, res) => {
    const libroId = Number(req.params.libroId);
    if (!Number.isInteger(libroId) || libroId < 1) {
        return res.status(400).json({ error: 'El identificador del libro no es válido.' });
    }
    try {
        const usuario = await requiereRol(req, res, ['editor', 'administrador']);
        if (!usuario) return;
        const datos = { ...req.body, intensidad: Number(req.body?.intensidad) };
        const errorValidacion = validarLibroAdministracion(datos);
        if (errorValidacion) return res.status(400).json({ error: errorValidacion });

        const libro = await authStore.updateCatalogBook(libroId, datos);
        if (!libro) return res.status(404).json({ error: 'El libro no existe.' });
        return res.json({ libro });
    } catch (error) {
        console.error('Error editando un libro:', error.message);
        return res.status(500).json({ error: 'No se pudo editar el libro.' });
    }
});

app.delete('/api/admin/catalogo/:libroId', async (req, res) => {
    const libroId = Number(req.params.libroId);
    if (!Number.isInteger(libroId) || libroId < 1) {
        return res.status(400).json({ error: 'El identificador del libro no es válido.' });
    }
    try {
        const usuario = await requiereRol(req, res, ['administrador']);
        if (!usuario) return;
        const resultado = await authStore.deleteCatalogBook(libroId);
        if (!resultado.changes) {
            return res.status(404).json({ error: 'El libro no existe.' });
        }
        return res.status(204).end();
    } catch (error) {
        console.error('Error eliminando un libro:', error.message);
        return res.status(500).json({ error: 'No se pudo eliminar el libro.' });
    }
});

function getSessionToken(req) {
    const cookieHeader = req.headers.cookie || '';
    for (const cookie of cookieHeader.split(';')) {
        const separator = cookie.indexOf('=');
        if (separator < 0 || cookie.slice(0, separator).trim() !== COOKIE_NAME) continue;
        return cookie.slice(separator + 1).trim();
    }
    return null;
}

function setSessionCookie(res, token) {
    res.cookie(COOKIE_NAME, token, {
        httpOnly: true,
        sameSite: 'lax',
        secure: process.env.NODE_ENV === 'production',
        path: '/',
        maxAge: SESSION_DURATION_MS
    });
}

function clearSessionCookie(res) {
    res.clearCookie(COOKIE_NAME, {
        httpOnly: true,
        sameSite: 'lax',
        secure: process.env.NODE_ENV === 'production',
        path: '/'
    });
}

function esCorreoValido(email) {
    return typeof email === 'string' &&
        email.length <= 254 &&
        /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function nombreValido(nombre) {
    return /^\p{L}\p{M}*(?:[ '\u2019-]?\p{L}\p{M}*)*$/u.test(nombre);
}

function supabaseAuthSolicitado() {
    return Boolean(process.env.SUPABASE_URL || process.env.SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_ANON_KEY);
}

function authProviderSolicitado() {
    const configured = String(process.env.AUTH_PROVIDER || '').trim().toLowerCase();
    if (['firebase', 'supabase', 'local'].includes(configured)) return configured;
    if (process.env.FIREBASE_API_KEY) return 'firebase';
    if (supabaseAuthSolicitado()) return 'supabase';
    return 'local';
}

function getFirebaseConfiguration() {
    const apiKey = String(process.env.FIREBASE_API_KEY || '').trim();
    return apiKey.length >= 20 && apiKey.length <= 200 ? { apiKey } : null;
}

async function solicitarFirebaseAuth(endpoint, body) {
    const configuration = getFirebaseConfiguration();
    if (!configuration) return null;
    const url = new URL(`/v1/${endpoint}`, 'https://identitytoolkit.googleapis.com');
    url.searchParams.set('key', configuration.apiKey);
    const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(15000)
    });
    const responseText = await response.text();
    let data = {};
    try {
        data = responseText ? JSON.parse(responseText) : {};
    } catch {
        data = {};
    }
    return { response, data };
}

function mensajeErrorFirebase(data, alternativa) {
    const codigo = String(data?.error?.message || data?.error?.status || '').split(':')[0].trim().toUpperCase();
    if (codigo === 'EMAIL_EXISTS' || codigo === 'FEDERATED_USER_ID_ALREADY_LINKED') {
        return 'Ese correo ya tiene una cuenta. Inicia sesión o solicita un nuevo enlace de confirmación.';
    }
    if (['INVALID_EMAIL', 'MISSING_EMAIL'].includes(codigo)) return 'Ese correo no es válido. Revisa la dirección e inténtalo otra vez.';
    if (codigo === 'WEAK_PASSWORD' || codigo.startsWith('WEAK_PASSWORD')) return 'La contraseña debe tener al menos 8 caracteres y cumplir los requisitos de seguridad.';
    if (['INVALID_LOGIN_CREDENTIALS', 'EMAIL_NOT_FOUND', 'INVALID_PASSWORD', 'USER_NOT_FOUND'].includes(codigo)) {
        return 'El correo o la contraseña no coinciden.';
    }
    if (codigo === 'USER_DISABLED') return 'Esta cuenta está desactivada. Contacta con la administración.';
    if (['TOO_MANY_ATTEMPTS_TRY_LATER', 'QUOTA_EXCEEDED'].includes(codigo)) return 'Firebase limitó temporalmente las solicitudes. Espera un momento e inténtalo otra vez.';
    if (codigo === 'OPERATION_NOT_ALLOWED') return 'Activa el proveedor Correo electrónico/contraseña en Firebase Authentication.';
    if (['INVALID_OOB_CODE', 'EXPIRED_OOB_CODE'].includes(codigo)) return 'El enlace venció o ya se utilizó. Solicita uno nuevo e inténtalo otra vez.';
    if (codigo === 'CONFIGURATION_NOT_FOUND' || codigo === 'API_KEY_INVALID') return 'Revisa la clave web y la configuración del proyecto Firebase.';
    return alternativa;
}

function getFirebaseContinueUrl(action) {
    const baseUrl = getAppBaseUrl();
    if (!baseUrl) return null;
    const url = new URL('/', baseUrl);
    url.searchParams.set(action === 'verify' ? 'firebaseVerified' : 'firebasePasswordReset', '1');
    return url.href;
}

async function sincronizarPerfilFirebase(usuarioFirebase, perfil = {}) {
    const email = typeof usuarioFirebase?.email === 'string' ? usuarioFirebase.email.trim().toLowerCase() : '';
    const firebaseUid = typeof usuarioFirebase?.localId === 'string' ? usuarioFirebase.localId : '';
    if (!email || !firebaseUid || !esCorreoValido(email)) throw new Error('Firebase no devolvió una cuenta válida.');

    let usuario = await authStore.findUserByEmail(email);
    if (!usuario) {
        const catalogo = await authStore.getCatalog();
        const generosDisponibles = new Set(catalogo.map(libro => String(libro.genero || '').trim()).filter(Boolean));
        let nombre = typeof perfil.nombre === 'string' ? perfil.nombre.normalize('NFC').trim() :
            typeof usuarioFirebase.displayName === 'string' ? usuarioFirebase.displayName.normalize('NFC').trim() : '';
        if (nombre.length > 80 || !nombreValido(nombre)) nombre = 'Lector';
        const generosEntrada = Array.isArray(perfil.generosFavoritos) ? perfil.generosFavoritos : [];
        const generosFavoritos = [...new Set(generosEntrada
            .filter(genero => typeof genero === 'string' && generosDisponibles.has(genero.trim()))
            .map(genero => genero.trim()))];
        if (!generosFavoritos.length) {
            const primerGenero = catalogo.find(libro => generosDisponibles.has(String(libro.genero || '').trim()))?.genero;
            if (primerGenero) generosFavoritos.push(String(primerGenero).trim());
        }
        const administrador = process.env.ADMIN_EMAIL && email === String(process.env.ADMIN_EMAIL).trim().toLowerCase();
        const passwordHash = await hashPassword(createSessionToken());
        try {
            usuario = await authStore.createUser(nombre, email, passwordHash, administrador ? 'administrador' : 'lector', generosFavoritos);
        } catch (error) {
            if (error.code !== 'SQLITE_CONSTRAINT') throw error;
            usuario = await authStore.findUserByEmail(email);
            if (!usuario) throw error;
        }
    }

    const administrador = process.env.ADMIN_EMAIL && email === String(process.env.ADMIN_EMAIL).trim().toLowerCase();
    if (administrador && usuario.rol !== 'administrador') {
        await authStore.setUserRole(usuario.id, 'administrador');
        usuario.rol = 'administrador';
    }
    await authStore.linkFirebaseUser(usuario.id, firebaseUid);
    usuario.firebase_uid = firebaseUid;
    return usuario;
}

function getSupabaseConfiguration() {
    const projectUrl = process.env.SUPABASE_URL;
    const apiKey = process.env.SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_ANON_KEY;
    if (!projectUrl || !apiKey) return null;
    try {
        const url = new URL(projectUrl);
        if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return null;
        if (process.env.NODE_ENV === 'production' && url.protocol !== 'https:') return null;
        return { url, apiKey };
    } catch {
        return null;
    }
}

function getAppBaseUrl() {
    const localDefault = process.env.NODE_ENV === 'production'
        ? process.env.RENDER_EXTERNAL_URL
        : `http://localhost:${process.env.PORT || 3001}`;
    const configuredUrl = process.env.APP_BASE_URL || localDefault;
    if (!configuredUrl) return null;
    try {
        const url = new URL(configuredUrl);
        if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return null;
        if (process.env.NODE_ENV === 'production' && url.protocol !== 'https:') return null;
        return url;
    } catch {
        return null;
    }
}

function getSupabaseRedirectUrl() {
    const baseUrl = getAppBaseUrl();
    return baseUrl ? new URL('/', baseUrl).href : null;
}

async function solicitarSupabaseAuth(endpoint, { method = 'POST', body, accessToken } = {}) {
    const configuration = getSupabaseConfiguration();
    if (!configuration) return null;
    const url = new URL(`/auth/v1/${endpoint}`, configuration.url);
    const headers = { apikey: configuration.apiKey };
    if (body) headers['Content-Type'] = 'application/json';
    if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
    const response = await fetch(url, {
        method,
        headers,
        ...(body ? { body: JSON.stringify(body) } : {}),
        signal: AbortSignal.timeout(15000)
    });
    const responseText = await response.text();
    let data = {};
    try {
        data = responseText ? JSON.parse(responseText) : {};
    } catch {
        data = {};
    }
    return { response, data };
}

function mensajeErrorSupabase(data, alternativa) {
    const codigo = String(data?.code || data?.error_code || '').toLowerCase();
    const mensaje = String(data?.msg || data?.message || data?.error_description || data?.error || '').toLowerCase();
    if (codigo === 'email_exists' || codigo === 'user_already_exists' ||
        mensaje.includes('already registered') || mensaje.includes('already exists')) {
        return 'Ese correo ya tiene una cuenta. Inicia sesión o reenvía el enlace de confirmación.';
    }
    if (codigo.includes('email_address_invalid') || mensaje.includes('invalid email')) {
        return 'Ese correo no es válido. Revisa la dirección e inténtalo otra vez.';
    }
    if (codigo.includes('weak_password') || mensaje.includes('password should')) {
        return 'La contraseña no cumple los requisitos de Supabase. Usa una contraseña más segura.';
    }
    if (codigo.includes('email_not_confirmed') || mensaje.includes('email not confirmed')) {
        return 'Confirma tu correo desde el enlace que te enviamos antes de iniciar sesión.';
    }
    if (codigo.includes('over_email_send_rate_limit') || mensaje.includes('email rate limit')) {
        return 'Supabase alcanzó el límite temporal de correos. Inténtalo de nuevo más tarde.';
    }
    if (codigo.includes('email_address_not_authorized') || mensaje.includes('email address not authorized')) {
        return 'El correo no está autorizado por el envío de prueba de Supabase. Configura SMTP personalizado para enviar a cualquier cuenta.';
    }
    if (mensaje.includes('smtp') || mensaje.includes('sending confirmation email') ||
        mensaje.includes('error sending email') || mensaje.includes('535 5.7.8') ||
        mensaje.includes('username and password not accepted')) {
        return 'Supabase no pudo enviar el correo de confirmación. Revisa el servidor SMTP, el remitente y su contraseña.';
    }
    if (codigo.includes('over_request_rate_limit') || mensaje.includes('too many requests')) {
        return 'Supabase limitó temporalmente las solicitudes. Espera un momento e inténtalo otra vez.';
    }
    return codigo ? `${alternativa} (código de Supabase: ${codigo}).` : alternativa;
}

async function sincronizarPerfilSupabase(usuarioSupabase) {
    const email = typeof usuarioSupabase?.email === 'string'
        ? usuarioSupabase.email.trim().toLowerCase()
        : '';
    const supabaseUid = typeof usuarioSupabase?.id === 'string' ? usuarioSupabase.id : '';
    if (!email || !supabaseUid || !esCorreoValido(email)) {
        throw new Error('Supabase no devolvió una cuenta verificada válida.');
    }

    let usuario = await authStore.findUserByEmail(email);
    if (!usuario) {
        const catalogo = await authStore.getCatalog();
        const generosDisponibles = new Set(catalogo.map(libro => String(libro.genero || '').trim()).filter(Boolean));
        const metadata = usuarioSupabase.user_metadata || {};
        let nombre = typeof metadata.nombre === 'string' ? metadata.nombre.normalize('NFC').trim() : '';
        if (nombre.length > 80 || !nombreValido(nombre)) nombre = 'Lector';
        const generosMetadata = Array.isArray(metadata.generosFavoritos) ? metadata.generosFavoritos : [];
        const generosFavoritos = [...new Set(generosMetadata
            .filter(genero => typeof genero === 'string' && generosDisponibles.has(genero.trim()))
            .map(genero => genero.trim()))];
        if (!generosFavoritos.length) {
            const primerGenero = catalogo.find(libro => generosDisponibles.has(String(libro.genero || '').trim()))?.genero;
            if (primerGenero) generosFavoritos.push(String(primerGenero).trim());
        }
        const administrador = process.env.ADMIN_EMAIL &&
            email === String(process.env.ADMIN_EMAIL).trim().toLowerCase();
        const passwordHash = await hashPassword(createSessionToken());
        try {
            usuario = await authStore.createUser(
                nombre,
                email,
                passwordHash,
                administrador ? 'administrador' : 'lector',
                generosFavoritos
            );
        } catch (error) {
            if (error.code !== 'SQLITE_CONSTRAINT') throw error;
            usuario = await authStore.findUserByEmail(email);
            if (!usuario) throw error;
        }
    }

    const administrador = process.env.ADMIN_EMAIL &&
        email === String(process.env.ADMIN_EMAIL).trim().toLowerCase();
    if (administrador && usuario.rol !== 'administrador') {
        await authStore.setUserRole(usuario.id, 'administrador');
        usuario.rol = 'administrador';
    }
    await authStore.linkSupabaseUser(usuario.id, supabaseUid);
    return usuario;
}

async function verificarContrasenaCuenta(usuario, password) {
    if (usuario?.firebase_uid) {
        if (!getFirebaseConfiguration()) return false;
        const resultado = await solicitarFirebaseAuth('accounts:signInWithPassword', {
            email: usuario.email,
            password,
            returnSecureToken: true
        });
        return Boolean(resultado?.response.ok && resultado.data.localId === usuario.firebase_uid);
    }
    if (usuario?.supabase_uid) {
        if (!getSupabaseConfiguration()) return false;
        const resultado = await solicitarSupabaseAuth('token?grant_type=password', {
            body: { email: usuario.email, password }
        });
        return Boolean(resultado.response.ok && resultado.data.user?.id === usuario.supabase_uid);
    }
    return verifyPassword(password, usuario?.password_hash);
}

function hashCodigoMfaCorreo(userId, code, context = 'setup') {
    const key = process.env.MFA_ENCRYPTION_KEY;
    if (!key) throw new Error('La clave MFA no está configurada.');
    return crypto.createHmac('sha256', key).update(`mfa-email:${userId}:${context}:${code}`).digest('hex');
}

function compararHashSeguro(expected, actual) {
    if (typeof expected !== 'string' || typeof actual !== 'string' ||
        !/^[a-f0-9]{64}$/i.test(expected) || !/^[a-f0-9]{64}$/i.test(actual)) return false;
    return crypto.timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(actual, 'hex'));
}

function crearCodigoMfaCorreo() {
    return crypto.randomInt(0, 1000000).toString().padStart(6, '0');
}

function usuarioPublico(usuario) {
    let generosFavoritos = [];
    if (Array.isArray(usuario.generos_favoritos)) {
        generosFavoritos = usuario.generos_favoritos;
    } else if (typeof usuario.generos_favoritos === 'string') {
        try {
            const parsed = JSON.parse(usuario.generos_favoritos);
            if (Array.isArray(parsed)) generosFavoritos = parsed;
        } catch {
            generosFavoritos = [];
        }
    }
    if (!generosFavoritos.length && usuario.genero_favorito) {
        generosFavoritos = [usuario.genero_favorito];
    }
    return {
        id: usuario.id,
        nombre: usuario.nombre,
        email: usuario.email,
        rol: usuario.rol || 'lector',
        generoFavorito: usuario.genero_favorito || generosFavoritos[0] || '',
        generosFavoritos,
        mfaEnabled: Boolean(usuario.mfa_enabled),
        mfaMethod: usuario.mfa_email_enabled ? 'email' : 'totp'
    };
}

async function verificarFactorMfa(usuario, codigo) {
    if (!usuario || !usuario.mfa_enabled || typeof codigo !== 'string' || codigo.length > 80) {
        return false;
    }
    if (/^\d{6}$/.test(codigo)) {
        const secreto = decryptSecret(usuario.mfa_secret_enc);
        const contador = verifyTotp(secreto, codigo);
        if (contador === null || contador <= Number(usuario.mfa_last_counter)) return false;
        const resultado = await authStore.consumeMfaCounter(usuario.id, contador);
        return resultado.changes === 1;
    }
    const hash = hashRecoveryCode(codigo, usuario.id);
    return authStore.consumeRecoveryCode(usuario.id, hash);
}

app.post('/api/auth/register', (req, res, next) => limitarIntentos(req, res, next), async (req, res) => {
    const nombre = typeof req.body?.nombre === 'string' ? req.body.nombre.trim() : '';
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const generosFavoritosEntrada = Array.isArray(req.body?.generosFavoritos)
        ? req.body.generosFavoritos
        : typeof req.body?.generoFavorito === 'string' ? [req.body.generoFavorito] : [];
    const generosFavoritos = [...new Set(generosFavoritosEntrada
        .filter(genero => typeof genero === 'string')
        .map(genero => genero.trim())
        .filter(Boolean))];

    const nombreNormalizado = nombre.normalize('NFC');
    if (nombreNormalizado.length < 1 || nombreNormalizado.length > 80 || !nombreValido(nombreNormalizado)) {
        return res.status(400).json({ error: 'El nombre debe contener solo letras, espacios, apóstrofes o guiones (máximo 80 caracteres).'});
    }
    if (!esCorreoValido(email)) {
        return res.status(400).json({ error: 'Escribe un correo electrónico válido.' });
    }
    if (!esContrasenaSegura(password)) {
        return res.status(400).json({ error: 'La contraseña debe tener 8-128 caracteres e incluir mayúscula, minúscula, número y símbolo.' });
    }
    if (!generosFavoritos.length || generosFavoritos.length > 10) {
        return res.status(400).json({ error: 'Selecciona entre uno y diez géneros favoritos.' });
    }
    try {
        const generosDisponibles = new Set((await authStore.getCatalog())
            .map(libro => String(libro.genero || '').trim())
            .filter(Boolean));
        if (generosFavoritos.some(genero => !generosDisponibles.has(genero))) {
            return res.status(400).json({ error: 'Escoge los géneros favoritos de la lista.' });
        }
        if (authProviderSolicitado() === 'firebase') {
            if (!getFirebaseConfiguration()) {
                return res.status(503).json({ error: 'Firebase está seleccionado, pero falta FIREBASE_API_KEY en el archivo .env.' });
            }
            const continueUrl = getFirebaseContinueUrl('verify');
            if (!continueUrl) return res.status(503).json({ error: 'Configura APP_BASE_URL para regresar a la página después de confirmar el correo.' });

            const altaFirebase = await solicitarFirebaseAuth('accounts:signUp', {
                email,
                password,
                displayName: nombreNormalizado,
                returnSecureToken: true
            });
            if (!altaFirebase.response.ok || !altaFirebase.data.localId || !altaFirebase.data.idToken) {
                const codigo = String(altaFirebase.data?.error?.message || '').split(':')[0].toUpperCase();
                const reenviarConfirmacion = codigo === 'EMAIL_EXISTS';
                return res.status(altaFirebase.response.status === 429 ? 429 : reenviarConfirmacion ? 409 : 400).json({
                    error: mensajeErrorFirebase(altaFirebase.data, 'Firebase no pudo crear la cuenta. Revisa la configuración e inténtalo otra vez.'),
                    ...(reenviarConfirmacion ? { reenviarConfirmacion: true } : {})
                });
            }

            await authStore.savePendingFirebaseProfile(
                altaFirebase.data.localId,
                altaFirebase.data.email || email,
                nombreNormalizado,
                generosFavoritos
            );

            const correoConfirmacion = await solicitarFirebaseAuth('accounts:sendOobCode', {
                requestType: 'VERIFY_EMAIL',
                idToken: altaFirebase.data.idToken,
                continueUrl
            });
            if (!correoConfirmacion.response.ok) {
                console.error('Firebase creó la cuenta, pero no pudo enviar la confirmación:', correoConfirmacion.data?.error?.message || 'error desconocido');
                return res.status(correoConfirmacion.response.status === 429 ? 429 : 502).json({
                    error: mensajeErrorFirebase(correoConfirmacion.data, 'La cuenta se creó, pero Firebase no pudo enviar el correo. Vuelve a intentarlo con el mismo correo y usa “Reenviar enlace”.'),
                    reenviarConfirmacion: true
                });
            }
            return res.status(201).json({
                confirmationRequired: true,
                mensaje: 'Cuenta creada. Revisa tu correo y abre el enlace de Firebase para confirmar; después podrás iniciar sesión.'
            });
        }

        if (authProviderSolicitado() === 'supabase') {
            if (!getSupabaseConfiguration()) {
                return res.status(503).json({ error: 'Completa SUPABASE_URL y SUPABASE_PUBLISHABLE_KEY en la configuración local.' });
            }
            const redirectTo = getSupabaseRedirectUrl();
            if (!redirectTo) {
                return res.status(503).json({ error: 'Configura APP_BASE_URL y permite esa URL en Supabase Auth.' });
            }
            const query = new URLSearchParams({ redirect_to: redirectTo });
            const resultadoSupabase = await solicitarSupabaseAuth(`signup?${query}`, {
                body: {
                    email,
                    password,
                    data: { nombre: nombreNormalizado, generosFavoritos }
                }
            });
            if (!resultadoSupabase.response.ok) {
                const status = resultadoSupabase.response.status === 429 ? 429 : 502;
                const codigoError = String(resultadoSupabase.data?.code || resultadoSupabase.data?.error_code || '').toLowerCase();
                const mensajeError = String(resultadoSupabase.data?.msg || resultadoSupabase.data?.message || resultadoSupabase.data?.error_description || resultadoSupabase.data?.error || '').toLowerCase();
                const correoPuedeEstarPendiente = codigoError.includes('email_exists') ||
                    codigoError.includes('unexpected_failure') || mensajeError.includes('already registered') ||
                    mensajeError.includes('already exists') || mensajeError.includes('confirmation email') ||
                    mensajeError.includes('smtp');
                return res.status(status).json({
                    error: mensajeErrorSupabase(resultadoSupabase.data, 'Supabase no pudo crear la cuenta. Revisa el correo y vuelve a intentarlo.'),
                    ...(correoPuedeEstarPendiente ? { reenviarConfirmacion: true } : {})
                });
            }
            if (resultadoSupabase.data.access_token && resultadoSupabase.data.user) {
                const usuario = await sincronizarPerfilSupabase(resultadoSupabase.data.user);
                const token = createSessionToken();
                await authStore.createSession(hashSessionToken(token), usuario.id, Date.now() + SESSION_DURATION_MS);
                setSessionCookie(res, token);
                return res.status(201).json({ usuario: usuarioPublico(usuario) });
            }
            return res.status(201).json({
                confirmationRequired: true,
                mensaje: 'Te enviamos un enlace para confirmar tu correo. Confírmalo antes de iniciar sesión.'
            });
        }
        if (await authStore.findUserByEmail(email)) {
            return res.status(409).json({ error: 'Ya existe una cuenta con ese correo.' });
        }

        const passwordHash = await hashPassword(password);
        const administrador = process.env.ADMIN_EMAIL &&
            email === String(process.env.ADMIN_EMAIL).trim().toLowerCase();
        const rol = administrador ? 'administrador' : 'lector';
        const usuario = await authStore.createUser(nombreNormalizado, email, passwordHash, rol, generosFavoritos);
        const token = createSessionToken();
        const tokenHash = hashSessionToken(token);
        try {
            await authStore.createSession(tokenHash, usuario.id, Date.now() + SESSION_DURATION_MS);
        } catch (error) {
            console.error('Cuenta creada, pero no se pudo iniciar la sesión:', error.message);
            return res.status(500).json({
                error: 'La cuenta se creó, pero no pudimos iniciar la sesión. Intenta iniciar sesión.'
            });
        }

        setSessionCookie(res, token);
        return res.status(201).json({ usuario: usuarioPublico(usuario) });
    } catch (error) {
        if (error.code === 'SQLITE_CONSTRAINT' && error.message.includes('usuarios.email')) {
            return res.status(409).json({ error: 'Ya existe una cuenta con ese correo.' });
        }
        console.error('Error registrando una cuenta:', error.message);
        return res.status(500).json({ error: 'No se pudo crear la cuenta. Inténtalo de nuevo.' });
    }
});

app.post('/api/auth/resend-confirmation', (req, res, next) => limitarIntentos(req, res, next), async (req, res) => {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    if (!esCorreoValido(email)) {
        return res.status(400).json({ error: 'Escribe un correo electrónico válido.' });
    }
    if (authProviderSolicitado() === 'firebase') {
        const password = typeof req.body?.password === 'string' ? req.body.password : '';
        if (!getFirebaseConfiguration()) return res.status(503).json({ error: 'Firebase no está configurado. Falta FIREBASE_API_KEY en .env.' });
        if (password.length < 1 || password.length > 128) return res.status(400).json({ error: 'Escribe tu contraseña para verificar la cuenta y reenviar el enlace.' });
        const continueUrl = getFirebaseContinueUrl('verify');
        if (!continueUrl) return res.status(503).json({ error: 'Configura APP_BASE_URL antes de reenviar el enlace.' });
        try {
            const acceso = await solicitarFirebaseAuth('accounts:signInWithPassword', { email, password, returnSecureToken: true });
            if (!acceso.response.ok || !acceso.data.idToken) {
                return res.status(401).json({ error: 'El correo o la contraseña no coinciden. Inténtalo otra vez.' });
            }
            const consulta = await solicitarFirebaseAuth('accounts:lookup', { idToken: acceso.data.idToken });
            if (!consulta.response.ok) return res.status(502).json({ error: mensajeErrorFirebase(consulta.data, 'Firebase no pudo revisar la cuenta. Inténtalo más tarde.') });
            const cuenta = consulta.data.users?.[0];
            if (cuenta?.emailVerified) return res.json({ mensaje: 'Ese correo ya está confirmado. Puedes iniciar sesión.' });

            const resultado = await solicitarFirebaseAuth('accounts:sendOobCode', {
                requestType: 'VERIFY_EMAIL',
                idToken: acceso.data.idToken,
                continueUrl
            });
            if (!resultado.response.ok) {
                return res.status(resultado.response.status === 429 ? 429 : 502).json({
                    error: mensajeErrorFirebase(resultado.data, 'Firebase no pudo reenviar el enlace. Espera un momento e inténtalo otra vez.')
                });
            }
            return res.json({ mensaje: 'Enviamos un nuevo enlace de confirmación. Revisa también la carpeta de correo no deseado.' });
        } catch (error) {
            console.error('Error reenviando confirmación de Firebase:', error.message);
            return res.status(503).json({ error: 'No pudimos conectar con Firebase para reenviar el enlace.' });
        }
    }
    if (authProviderSolicitado() !== 'supabase' || !getSupabaseConfiguration()) {
        return res.status(503).json({ error: 'El reenvío de confirmación requiere Supabase Auth configurado.' });
    }
    const redirectTo = getSupabaseRedirectUrl();
    if (!redirectTo) {
        return res.status(503).json({ error: 'Configura APP_BASE_URL y permite esa URL en Supabase Auth.' });
    }
    const query = new URLSearchParams({ type: 'signup', redirect_to: redirectTo });
    try {
        const resultado = await solicitarSupabaseAuth(`resend?${query}`, { body: { email } });
        if (!resultado.response.ok) {
            const codigo = String(resultado.data?.code || resultado.data?.error_code || '').toLowerCase();
            const mensaje = String(resultado.data?.msg || resultado.data?.message || resultado.data?.error_description || resultado.data?.error || '').toLowerCase();
            if (codigo.includes('email_not_found') || mensaje.includes('user not found')) {
                return res.json({ mensaje: 'Si la cuenta necesita confirmación, recibirás un nuevo enlace.' });
            }
            return res.status(resultado.response.status === 429 ? 429 : 502).json({
                error: mensajeErrorSupabase(resultado.data, 'No se pudo reenviar el enlace. Revisa la configuración del correo e inténtalo más tarde.')
            });
        }
        return res.json({ mensaje: 'Si la cuenta necesita confirmación, recibirás un nuevo enlace.' });
    } catch (error) {
        console.error('Error reenviando confirmación de Supabase:', error.message);
        return res.status(502).json({ error: 'No pudimos conectar con Supabase para reenviar el enlace.' });
    }
});

app.post('/api/auth/login', (req, res, next) => limitarIntentos(req, res, next), async (req, res) => {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (!esCorreoValido(email) || password.length < 1 || password.length > 128) {
        return res.status(400).json({ error: 'Escribe tu correo y contraseña.' });
    }

    try {
        let usuario;
        if (authProviderSolicitado() === 'firebase') {
            if (!getFirebaseConfiguration()) return res.status(503).json({ error: 'Firebase está seleccionado, pero falta FIREBASE_API_KEY en .env.' });
            const acceso = await solicitarFirebaseAuth('accounts:signInWithPassword', { email, password, returnSecureToken: true });
            if (!acceso.response.ok || !acceso.data.idToken) {
                const codigo = String(acceso.data?.error?.message || '').split(':')[0].toUpperCase();
                return res.status(['TOO_MANY_ATTEMPTS_TRY_LATER', 'QUOTA_EXCEEDED'].includes(codigo) ? 429 : 401).json({
                    error: mensajeErrorFirebase(acceso.data, 'El correo o la contraseña no coinciden.')
                });
            }
            const consulta = await solicitarFirebaseAuth('accounts:lookup', { idToken: acceso.data.idToken });
            if (!consulta.response.ok || !consulta.data.users?.[0]) {
                return res.status(502).json({ error: mensajeErrorFirebase(consulta.data, 'Firebase no pudo validar el correo de la cuenta.') });
            }
            const cuentaFirebase = consulta.data.users[0];
            if (!cuentaFirebase.emailVerified) {
                return res.status(403).json({
                    error: 'Confirma tu correo desde el enlace que te enviamos antes de iniciar sesión.',
                    reenviarConfirmacion: true
                });
            }
            const perfilPendiente = await authStore.getPendingFirebaseProfile(cuentaFirebase.localId);
            let generosPendientes = [];
            try {
                const guardados = JSON.parse(perfilPendiente?.generos_favoritos || '[]');
                if (Array.isArray(guardados)) generosPendientes = guardados;
            } catch {
                generosPendientes = [];
            }
            usuario = await sincronizarPerfilFirebase(cuentaFirebase, {
                nombre: perfilPendiente?.nombre || cuentaFirebase.displayName,
                generosFavoritos: generosPendientes
            });
            if (perfilPendiente) await authStore.deletePendingFirebaseProfile(cuentaFirebase.localId);
        } else if (authProviderSolicitado() === 'supabase') {
            if (!getSupabaseConfiguration()) {
                return res.status(503).json({ error: 'Completa SUPABASE_URL y SUPABASE_PUBLISHABLE_KEY en la configuración local.' });
            }
            const resultadoSupabase = await solicitarSupabaseAuth('token?grant_type=password', {
                body: { email, password }
            });
            if (!resultadoSupabase.response.ok || !resultadoSupabase.data.user) {
                const mensaje = mensajeErrorSupabase(resultadoSupabase.data, 'El correo o la contraseña no coinciden.');
                const noConfirmado = mensaje.startsWith('Confirma tu correo');
                const limite = resultadoSupabase.response.status === 429 ? 429 : noConfirmado ? 403 : 401;
                return res.status(limite).json({ error: mensaje });
            }
            usuario = await sincronizarPerfilSupabase(resultadoSupabase.data.user);
        } else {
            usuario = await authStore.findUserByEmail(email);
            if (!usuario || !(await verifyPassword(password, usuario.password_hash))) {
                return res.status(401).json({ error: 'El correo o la contraseña no coinciden.' });
            }
        }

        if (usuario.mfa_enabled) {
            if (!isMfaConfigured()) {
                return res.status(503).json({
                    error: 'El segundo factor está activo, pero el servidor no tiene configurada su clave segura. Contacta con la administración.'
                });
            }
            const challengeToken = createSessionToken();
            const challengeHash = hashSessionToken(challengeToken);
            const challengeExpiresAt = Date.now() + 5 * 60 * 1000;
            if (usuario.mfa_email_enabled) {
                if (!getResendConfiguration()) {
                    return res.status(503).json({ error: 'El MFA por correo necesita configurar Resend en el servidor.' });
                }
                const code = crearCodigoMfaCorreo();
                await authStore.createMfaChallenge(challengeHash, usuario.id, challengeExpiresAt);
                await authStore.saveMfaChallengeEmailCode(
                    challengeHash,
                    hashCodigoMfaCorreo(usuario.id, code, challengeHash),
                    challengeExpiresAt
                );
                try {
                    await enviarCorreoResend({
                        to: usuario.email,
                        subject: 'Tu código de acceso a Entre Sombras y Páginas',
                        html: `<p>Tu código para iniciar sesión es <strong>${code}</strong>.</p><p>Vence en cinco minutos. Si no solicitaste el acceso, ignora este mensaje.</p>`,
                        text: `Tu código para iniciar sesión es ${code}. Vence en cinco minutos. Si no solicitaste el acceso, ignora este mensaje.`
                    });
                } catch (error) {
                    await authStore.deleteMfaChallenge(challengeHash);
                    console.error('No se pudo enviar el código MFA:', error.message);
                    return res.status(503).json({ error: 'No pudimos enviar el código al correo de tu cuenta. Inténtalo más tarde.' });
                }
                return res.set('Cache-Control', 'no-store').json({
                    mfaRequired: true,
                    mfaMethod: 'email',
                    challengeToken,
                    message: 'Enviamos un código de acceso al correo asociado a tu cuenta.'
                });
            }
            await authStore.createMfaChallenge(challengeHash, usuario.id, challengeExpiresAt);
            return res.set('Cache-Control', 'no-store').json({ mfaRequired: true, mfaMethod: 'totp', challengeToken });
        }

        const token = createSessionToken();
        const tokenHash = hashSessionToken(token);
        await authStore.createSession(tokenHash, usuario.id, Date.now() + SESSION_DURATION_MS);
        setSessionCookie(res, token);
        return res.json({ usuario: usuarioPublico(usuario) });
    } catch (error) {
        console.error('Error iniciando sesión:', error.message);
        return res.status(500).json({ error: 'No se pudo iniciar sesión. Inténtalo de nuevo.' });
    }
});

app.post('/api/auth/mfa/login', (req, res, next) => limitarIntentos(req, res, next), async (req, res) => {
    const challengeHash = hashSessionToken(req.body?.challengeToken);
    const codigo = typeof req.body?.code === 'string' ? req.body.code.trim() : '';
    if (!challengeHash || !codigo || codigo.length > 80) {
        return res.status(400).json({ error: 'Escribe el código de seguridad o uno de recuperación.' });
    }
    if (!isMfaConfigured()) {
        return res.status(503).json({ error: 'El segundo factor no está disponible en este servidor.' });
    }

    try {
        const desafio = await authStore.findMfaChallenge(challengeHash);
        if (!desafio || !desafio.mfa_enabled) {
            return res.status(401).json({ error: 'El código no es válido o el intento venció. Inicia sesión de nuevo.' });
        }
        let factorValido = false;
        if (desafio.mfa_email_enabled) {
            if (/^\d{6}$/.test(codigo)) {
                const hashIngresado = hashCodigoMfaCorreo(desafio.id, codigo, challengeHash);
                factorValido = desafio.email_code_expires_at > Date.now() &&
                    compararHashSeguro(desafio.email_code_hash, hashIngresado);
            } else {
                factorValido = await authStore.consumeRecoveryCode(
                    desafio.id,
                    hashRecoveryCode(codigo, desafio.id)
                );
            }
        } else {
            factorValido = await verificarFactorMfa(desafio, codigo);
        }
        if (!factorValido) {
            await authStore.recordMfaChallengeFailure(challengeHash);
            return res.status(401).json({ error: 'El código no coincide o ya fue utilizado.' });
        }
        const desafioConsumido = await authStore.consumeMfaChallenge(challengeHash);
        if (!desafioConsumido.changes) {
            return res.status(401).json({ error: 'El intento venció. Inicia sesión de nuevo.' });
        }

        const token = createSessionToken();
        const tokenHash = hashSessionToken(token);
        await authStore.createSession(tokenHash, desafio.id, Date.now() + SESSION_DURATION_MS);
        setSessionCookie(res, token);
        return res.json({ usuario: usuarioPublico(desafio) });
    } catch (error) {
        console.error('Error verificando el segundo factor:', error.message);
        return res.status(500).json({ error: 'No se pudo verificar el segundo factor. Inténtalo de nuevo.' });
    }
});

app.get('/api/auth/mfa/status', async (req, res) => {
    try {
        const usuario = await getCurrentUser(req);
        if (!usuario) return res.status(401).json({ error: 'Inicia sesión para consultar la seguridad de tu cuenta.' });
        const codigos = usuario.mfa_enabled
            ? await authStore.countMfaRecoveryCodes(usuario.id)
            : { count: 0 };
        return res.json({
            available: isMfaConfigured(),
            emailAvailable: isMfaConfigured() && Boolean(getResendConfiguration()),
            enabled: Boolean(usuario.mfa_enabled),
            method: usuario.mfa_email_enabled ? 'email' : 'totp',
            recoveryCodesRemaining: codigos.count
        });
    } catch (error) {
        console.error('Error consultando el estado MFA:', error.message);
        return res.status(500).json({ error: 'No se pudo consultar la seguridad de tu cuenta.' });
    }
});

app.post('/api/auth/mfa/email/setup', (req, res, next) => limitarIntentos(req, res, next), async (req, res) => {
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (!password || password.length > 128) {
        return res.status(400).json({ error: 'Confirma tu contraseña actual para configurar el código por correo.' });
    }
    const resend = getResendConfiguration();
    if (!isMfaConfigured() || !resend) {
        return res.status(503).json({ error: 'Configura MFA_ENCRYPTION_KEY, RESEND_API_KEY, EMAIL_FROM y APP_BASE_URL en el servidor.' });
    }
    try {
        const usuario = await getCurrentUser(req);
        if (!usuario) return res.status(401).json({ error: 'Inicia sesión para configurar MFA.' });
        const datosMfa = await authStore.getUserMfa(usuario.id);
        if (!datosMfa || !(await verificarContrasenaCuenta(datosMfa, password))) {
            return res.status(401).json({ error: 'La contraseña actual no coincide.' });
        }
        if (datosMfa.mfa_enabled) return res.status(409).json({ error: 'MFA ya está activo en esta cuenta.' });
        const code = crearCodigoMfaCorreo();
        const expiresAt = Date.now() + 10 * 60 * 1000;
        const saved = await authStore.saveEmailMfaSetup(usuario.id, hashCodigoMfaCorreo(usuario.id, code), expiresAt);
        if (!saved.changes) return res.status(409).json({ error: 'No se pudo iniciar la configuración de MFA.' });
        try {
            await enviarCorreoResend({
                to: usuario.email,
                subject: 'Confirma el MFA por correo',
                html: `<p>Tu código para activar la verificación en dos pasos es <strong>${code}</strong>.</p><p>Vence en diez minutos. Si no solicitaste esta configuración, ignora este mensaje.</p>`,
                text: `Tu código para activar la verificación en dos pasos es ${code}. Vence en diez minutos. Si no solicitaste esta configuración, ignora este mensaje.`
            });
        } catch (error) {
            await authStore.deleteEmailMfaSetup(usuario.id);
            console.error('No se pudo enviar el código de configuración MFA:', error.message);
            return res.status(503).json({ error: 'No pudimos enviar el código. Revisa la configuración de correo e inténtalo de nuevo.' });
        }
        return res.set('Cache-Control', 'no-store').json({ sent: true });
    } catch (error) {
        console.error('Error iniciando MFA por correo:', error.message);
        return res.status(500).json({ error: 'No se pudo iniciar la configuración MFA.' });
    }
});

app.post('/api/auth/mfa/email/enable', (req, res, next) => limitarIntentos(req, res, next), async (req, res) => {
    const code = typeof req.body?.code === 'string' ? req.body.code.trim() : '';
    if (!/^\d{6}$/.test(code)) return res.status(400).json({ error: 'Escribe el código de seis dígitos que enviamos a tu correo.' });
    try {
        const usuario = await getCurrentUser(req);
        if (!usuario) return res.status(401).json({ error: 'Inicia sesión para activar MFA.' });
        const pending = await authStore.findEmailMfaSetup(usuario.id);
        if (!pending) return res.status(400).json({ error: 'El código venció o se agotaron los intentos. Solicita uno nuevo.' });
        const actualHash = hashCodigoMfaCorreo(usuario.id, code);
        if (!compararHashSeguro(pending.code_hash, actualHash)) {
            await authStore.recordEmailMfaSetupFailure(usuario.id);
            return res.status(401).json({ error: 'El código no coincide. Revisa tu correo e inténtalo otra vez.' });
        }
        const recoveryCodes = createRecoveryCodes();
        const hashes = recoveryCodes.map(value => hashRecoveryCode(value, usuario.id));
        const enabled = await authStore.enableEmailMfa(
            usuario.id,
            hashes,
            hashSessionToken(getSessionToken(req))
        );
        if (!enabled) return res.status(409).json({ error: 'MFA ya está activo o la cuenta cambió. Actualiza la página.' });
        return res.set('Cache-Control', 'no-store').json({ enabled: true, recoveryCodes });
    } catch (error) {
        console.error('Error activando MFA por correo:', error.message);
        return res.status(500).json({ error: 'No se pudo activar MFA por correo.' });
    }
});

app.post('/api/auth/mfa/email/disable', (req, res, next) => limitarIntentos(req, res, next), async (req, res) => {
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (!password || password.length > 128) return res.status(400).json({ error: 'Confirma tu contraseña actual para desactivar MFA.' });
    try {
        const usuario = await getCurrentUser(req);
        if (!usuario) return res.status(401).json({ error: 'Inicia sesión para desactivar MFA.' });
        const datosMfa = await authStore.getUserMfa(usuario.id);
        if (!datosMfa?.mfa_enabled || !datosMfa.mfa_email_enabled || !(await verificarContrasenaCuenta(datosMfa, password))) {
            return res.status(401).json({ error: 'La contraseña no coincide.' });
        }
        if (!(await authStore.disableMfa(usuario.id))) return res.status(409).json({ error: 'No se pudo desactivar MFA. Actualiza la página.' });
        clearSessionCookie(res);
        return res.json({ disabled: true });
    } catch (error) {
        console.error('Error desactivando MFA por correo:', error.message);
        return res.status(500).json({ error: 'No se pudo desactivar MFA.' });
    }
});

app.post('/api/auth/mfa/setup', (req, res, next) => limitarIntentos(req, res, next), async (req, res) => {
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (!password || password.length > 128) {
        return res.status(400).json({ error: 'Confirma tu contraseña actual para iniciar la configuración.' });
    }
    try {
        const usuario = await getCurrentUser(req);
        if (!usuario) return res.status(401).json({ error: 'Inicia sesión para configurar MFA.' });
        if (!isMfaConfigured()) {
            return res.status(503).json({ error: 'Falta configurar MFA_ENCRYPTION_KEY en el servidor.' });
        }
        const datosMfa = await authStore.getUserMfa(usuario.id);
        if (!datosMfa || !(await verificarContrasenaCuenta(datosMfa, password))) {
            return res.status(401).json({ error: 'La contraseña actual no coincide.' });
        }
        if (datosMfa.mfa_enabled) {
            return res.status(409).json({ error: 'MFA ya está activo en esta cuenta.' });
        }
        const secreto = createTotpSecret();
        const vence = Date.now() + 10 * 60 * 1000;
        const guardado = await authStore.saveMfaSetup(usuario.id, encryptSecret(secreto), vence);
        if (!guardado.changes) return res.status(409).json({ error: 'No se pudo iniciar la configuración MFA.' });
        return res.set('Cache-Control', 'no-store').json({
            secret: secreto,
            expiresAt: vence,
            issuer: MFA_ISSUER
        });
    } catch (error) {
        console.error('Error iniciando la configuración MFA:', error.message);
        return res.status(500).json({ error: 'No se pudo iniciar la configuración MFA.' });
    }
});

app.post('/api/auth/mfa/enable', (req, res, next) => limitarIntentos(req, res, next), async (req, res) => {
    const codigo = typeof req.body?.code === 'string' ? req.body.code.trim() : '';
    if (!/^\d{6}$/.test(codigo)) {
        return res.status(400).json({ error: 'Escribe el código de seis dígitos de tu app.' });
    }
    try {
        const usuario = await getCurrentUser(req);
        if (!usuario) return res.status(401).json({ error: 'Inicia sesión para activar MFA.' });
        if (!isMfaConfigured()) {
            return res.status(503).json({ error: 'Falta configurar MFA_ENCRYPTION_KEY en el servidor.' });
        }
        const datosMfa = await authStore.getUserMfa(usuario.id);
        if (!datosMfa || datosMfa.mfa_enabled ||
            !datosMfa.mfa_pending_secret_enc || datosMfa.mfa_pending_expires_at <= Date.now()) {
            return res.status(400).json({ error: 'La configuración venció. Vuelve a iniciarla.' });
        }
        const secreto = decryptSecret(datosMfa.mfa_pending_secret_enc);
        const contador = verifyTotp(secreto, codigo);
        if (contador === null) {
            return res.status(400).json({ error: 'El código no coincide. Revisa la hora del teléfono e inténtalo otra vez.' });
        }
        const recoveryCodes = createRecoveryCodes();
        const hashes = recoveryCodes.map(code => hashRecoveryCode(code, usuario.id));
        const activado = await authStore.enableMfa(
            usuario.id,
            encryptSecret(secreto),
            contador,
            hashes,
            hashSessionToken(getSessionToken(req))
        );
        if (!activado) return res.status(409).json({ error: 'MFA ya está activo o la cuenta cambió. Actualiza la página.' });
        return res.set('Cache-Control', 'no-store').json({ enabled: true, recoveryCodes });
    } catch (error) {
        console.error('Error activando MFA:', error.message);
        return res.status(500).json({ error: 'No se pudo activar MFA. Inténtalo de nuevo.' });
    }
});

app.post('/api/auth/mfa/disable', (req, res, next) => limitarIntentos(req, res, next), async (req, res) => {
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const codigo = typeof req.body?.code === 'string' ? req.body.code.trim() : '';
    if (!password || password.length > 128 || !codigo || codigo.length > 80) {
        return res.status(400).json({ error: 'Confirma tu contraseña y el código de seguridad.' });
    }
    try {
        const usuario = await getCurrentUser(req);
        if (!usuario) return res.status(401).json({ error: 'Inicia sesión para desactivar MFA.' });
        if (!isMfaConfigured()) return res.status(503).json({ error: 'MFA no está disponible en este servidor.' });
        const datosMfa = await authStore.getUserMfa(usuario.id);
        if (!datosMfa?.mfa_enabled || !(await verificarContrasenaCuenta(datosMfa, password))) {
            return res.status(401).json({ error: 'La contraseña o el código no coinciden.' });
        }
        if (!(await verificarFactorMfa(datosMfa, codigo))) {
            return res.status(401).json({ error: 'La contraseña o el código no coinciden.' });
        }
        if (!(await authStore.disableMfa(usuario.id))) {
            return res.status(409).json({ error: 'No se pudo desactivar MFA. Actualiza la página.' });
        }
        clearSessionCookie(res);
        return res.json({ disabled: true });
    } catch (error) {
        console.error('Error desactivando MFA:', error.message);
        return res.status(500).json({ error: 'No se pudo desactivar MFA. Inténtalo de nuevo.' });
    }
});

app.get('/api/auth/me', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const token = getSessionToken(req);
    const tokenHash = hashSessionToken(token);
    if (!tokenHash) {
        if (token) clearSessionCookie(res);
        return res.json({ usuario: null });
    }

    try {
        const usuario = await authStore.findSessionUser(tokenHash);
        if (!usuario) clearSessionCookie(res);
        return res.json({ usuario });
    } catch (error) {
        console.error('Error consultando la sesión:', error.message);
        return res.status(500).json({ error: 'No se pudo consultar la sesión.' });
    }
});

app.put('/api/auth/preferences', async (req, res) => {
    try {
        const usuario = await getCurrentUser(req);
        if (!usuario) return res.status(401).json({ error: 'Inicia sesión para guardar tus preferencias.' });

        const entrada = req.body?.generosFavoritos;
        if (!Array.isArray(entrada) || entrada.length < 1 || entrada.length > 10 ||
            entrada.some(genero => typeof genero !== 'string')) {
            return res.status(400).json({ error: 'Elige entre 1 y 10 géneros.' });
        }

        const catalogo = await authStore.getCatalog();
        const disponibles = new Set(catalogo.map(libro => String(libro.genero || '').trim()).filter(Boolean));
        const generosFavoritos = [...new Set(entrada.map(genero => genero.trim()).filter(Boolean))];
        if (!generosFavoritos.length || generosFavoritos.some(genero => !disponibles.has(genero))) {
            return res.status(400).json({ error: 'Elige géneros disponibles en el catálogo.' });
        }

        await authStore.updateUserFavoriteGenres(usuario.id, generosFavoritos);
        const tokenHash = hashSessionToken(getSessionToken(req));
        const usuarioActualizado = await authStore.findSessionUser(tokenHash);
        return res.json({ usuario: usuarioActualizado });
    } catch (error) {
        console.error('Error guardando los géneros favoritos:', error.message);
        return res.status(500).json({ error: 'No se pudieron guardar tus géneros. Inténtalo de nuevo.' });
    }
});

app.post('/api/auth/logout', async (req, res) => {
    const tokenHash = hashSessionToken(getSessionToken(req));
    try {
        if (tokenHash) await authStore.deleteSession(tokenHash);
        clearSessionCookie(res);
        return res.status(204).end();
    } catch (error) {
        console.error('Error cerrando sesión:', error.message);
        return res.status(500).json({ error: 'No se pudo cerrar la sesión.' });
    }
});

const PASSWORD_RESET_DURATION_MS = 60 * 60 * 1000;
const PASSWORD_RESET_MESSAGE =
    'Si la dirección corresponde a una cuenta, recibirás instrucciones para recuperar el acceso.';

function getResendConfiguration() {
    const apiKey = process.env.RESEND_API_KEY;
    const sender = process.env.EMAIL_FROM;
    const appBaseUrl = process.env.APP_BASE_URL;
    if (!apiKey || !sender || !appBaseUrl) return null;

    try {
        const baseUrl = new URL(appBaseUrl);
        if (!['http:', 'https:'].includes(baseUrl.protocol)) return null;
        if (baseUrl.username || baseUrl.password) return null;
        if (process.env.NODE_ENV === 'production' && baseUrl.protocol !== 'https:') return null;
        return { apiKey, sender, baseUrl };
    } catch {
        return null;
    }
}

async function enviarCorreoResend({ to, subject, html, text }) {
    const resend = getResendConfiguration();
    if (!resend) throw new Error('Resend no está configurado.');
    const response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
            Authorization: `Bearer ${resend.apiKey}`,
            'Content-Type': 'application/json'
        },
        body: JSON.stringify({ from: resend.sender, to: [to], subject, html, text }),
        signal: AbortSignal.timeout(10000)
    });
    if (!response.ok) throw new Error(`Resend respondió con HTTP ${response.status}.`);
}

app.post('/api/auth/forgot-password', (req, res, next) => limitarIntentos(req, res, next), async (req, res) => {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    if (!esCorreoValido(email)) {
        return res.status(400).json({ error: 'Escribe un correo electrónico válido.' });
    }
    if (authProviderSolicitado() === 'firebase') {
        if (!getFirebaseConfiguration()) return res.status(503).json({ error: 'Firebase está seleccionado, pero falta FIREBASE_API_KEY en .env.' });
        const continueUrl = getFirebaseContinueUrl('reset');
        if (!continueUrl) return res.status(503).json({ error: 'Configura APP_BASE_URL antes de solicitar la recuperación.' });
        try {
            const resultado = await solicitarFirebaseAuth('accounts:sendOobCode', {
                requestType: 'PASSWORD_RESET',
                email,
                continueUrl
            });
            const codigo = String(resultado.data?.error?.message || '').split(':')[0].toUpperCase();
            if (!resultado.response.ok && codigo === 'EMAIL_NOT_FOUND') {
                return res.status(202).json({ mensaje: PASSWORD_RESET_MESSAGE });
            }
            if (!resultado.response.ok) {
                return res.status(resultado.response.status === 429 ? 429 : 502).json({
                    error: mensajeErrorFirebase(resultado.data, 'Firebase no pudo enviar el enlace de recuperación. Inténtalo de nuevo más tarde.')
                });
            }
            return res.status(202).json({ mensaje: PASSWORD_RESET_MESSAGE });
        } catch (error) {
            console.error('Error solicitando recuperación con Firebase:', error.message);
            return res.status(503).json({ error: 'No pudimos conectar con Firebase para enviar la recuperación.' });
        }
    }
    if (authProviderSolicitado() === 'supabase') {
        if (!getSupabaseConfiguration()) {
            return res.status(503).json({ error: 'Completa SUPABASE_URL y SUPABASE_PUBLISHABLE_KEY en la configuración local.' });
        }
        const redirectTo = getSupabaseRedirectUrl();
        if (!redirectTo) return res.status(503).json({ error: 'Configura APP_BASE_URL y permite esa URL en Supabase Auth.' });
        const query = new URLSearchParams({ redirect_to: redirectTo });
        try {
            const resultadoSupabase = await solicitarSupabaseAuth(`recover?${query}`, { body: { email } });
            if (!resultadoSupabase.response.ok) {
                const status = resultadoSupabase.response.status === 429 ? 429 : 502;
                return res.status(status).json({
                    error: mensajeErrorSupabase(resultadoSupabase.data, 'No se pudo solicitar la recuperación. Inténtalo de nuevo.')
                });
            }
            return res.status(202).json({ mensaje: PASSWORD_RESET_MESSAGE });
        } catch (error) {
            console.error('Error solicitando recuperación con Supabase:', error.message);
            return res.status(503).json({ error: 'No pudimos conectar con Supabase para enviar la recuperación.' });
        }
    }
    const resend = getResendConfiguration();
    let baseUrl = resend?.baseUrl || null;
    const entornoLocal = process.env.NODE_ENV !== 'production';
    if (!baseUrl && entornoLocal) {
        try {
            const baseLocal = new URL(process.env.APP_BASE_URL || `http://localhost:${process.env.PORT || 3001}`);
            if (baseLocal.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(baseLocal.hostname)) {
                baseUrl = baseLocal;
            }
        } catch {
            baseUrl = null;
        }
    }
    if (!resend && !baseUrl) {
        return res.status(503).json({
            error: 'La recuperación por correo todavía no está configurada.'
        });
    }

    try {
        const usuario = await authStore.findUserByEmail(email);
        if (!usuario) return res.status(202).json({ mensaje: PASSWORD_RESET_MESSAGE });

        const token = createSessionToken();
        const tokenHash = hashSessionToken(token);
        await authStore.createPasswordReset(
            usuario.id,
            tokenHash,
            Date.now() + PASSWORD_RESET_DURATION_MS
        );
        const resetUrl = new URL('/', baseUrl);
        resetUrl.hash = `restablecer?token=${encodeURIComponent(token)}`;

        if (!resend) {
            return res.status(202).json({
                mensaje: 'El correo no está configurado en local. Usa el enlace local para cambiar la contraseña.',
                enlaceLocal: resetUrl.href
            });
        }

        try {
            const respuestaCorreo = await fetch('https://api.resend.com/emails', {
                method: 'POST',
                headers: {
                    Authorization: `Bearer ${resend.apiKey}`,
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({
                    from: resend.sender,
                    to: [email],
                    subject: 'Recupera el acceso a Entre Sombras y Páginas',
                    html: `<p>Recibimos una solicitud para cambiar la contraseña de tu cuenta.</p>
                      <p><a href="${resetUrl.href}">Crear una contraseña nueva</a></p>
                      <p>Este enlace vence en una hora. Si no solicitaste el cambio, puedes ignorar este mensaje.</p>`,
                    text: `Recibimos una solicitud para cambiar la contraseña de tu cuenta. Abre este enlace para crear una nueva: ${resetUrl.href}\n\nEl enlace vence en una hora. Si no solicitaste el cambio, puedes ignorar este mensaje.`
                }),
                signal: AbortSignal.timeout(10000)
            });
            if (!respuestaCorreo.ok) {
                throw new Error(`Resend respondió con HTTP ${respuestaCorreo.status}.`);
            }
        } catch (error) {
            console.error('No se pudo enviar el correo de recuperación:', error.message);
            if (entornoLocal) {
                return res.status(202).json({
                    mensaje: 'No se pudo enviar el correo desde local. Usa el enlace local para cambiar la contraseña.',
                    enlaceLocal: resetUrl.href
                });
            }
            await authStore.deletePasswordReset(usuario.id, tokenHash);
            return res.status(503).json({ error: 'No pudimos enviar el correo de recuperación. Inténtalo más tarde.' });
        }

        return res.status(202).json({ mensaje: PASSWORD_RESET_MESSAGE });
    } catch (error) {
        console.error('Error preparando la recuperación de contraseña:', error.message);
        return res.status(500).json({ error: 'No se pudo procesar la solicitud.' });
    }
});

app.post('/api/auth/reset-password', (req, res, next) => limitarIntentos(req, res, next), async (req, res) => {
    const token = typeof req.body?.token === 'string' ? req.body.token : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (req.body?.proveedor === 'firebase') {
        if (!getFirebaseConfiguration()) return res.status(503).json({ error: 'Firebase no está configurado en este servidor.' });
        if (!token || token.length > 4096) return res.status(400).json({ error: 'El enlace de recuperación no es válido o ya venció.' });
        if (!esContrasenaSegura(password)) return res.status(400).json({ error: 'La contraseña debe tener 8-128 caracteres e incluir mayúscula, minúscula, número y símbolo.' });
        try {
            const resultado = await solicitarFirebaseAuth('accounts:resetPassword', { oobCode: token, newPassword: password });
            if (!resultado.response.ok || !resultado.data.email) {
                return res.status(resultado.response.status === 429 ? 429 : 400).json({
                    error: mensajeErrorFirebase(resultado.data, 'El enlace de recuperación no es válido o ya venció. Solicita uno nuevo.')
                });
            }
            const usuario = await authStore.findUserByEmail(String(resultado.data.email).toLowerCase());
            if (usuario) await authStore.deleteUserSessions(usuario.id);
            clearSessionCookie(res);
            return res.json({ mensaje: 'La contraseña se actualizó. Inicia sesión con tu nueva contraseña.' });
        } catch (error) {
            console.error('Error actualizando la contraseña con Firebase:', error.message);
            return res.status(503).json({ error: 'No pudimos conectar con Firebase para actualizar la contraseña.' });
        }
    }
    if (req.body?.proveedor === 'supabase') {
        if (!getSupabaseConfiguration()) return res.status(503).json({ error: 'Supabase no está configurado en este servidor.' });
        if (!token || token.length > 4096) return res.status(400).json({ error: 'El enlace de recuperación no es válido o ya venció.' });
        if (!esContrasenaSegura(password)) {
            return res.status(400).json({ error: 'La contraseña debe tener 8-128 caracteres e incluir mayúscula, minúscula, número y símbolo.' });
        }
        try {
            const resultadoSupabase = await solicitarSupabaseAuth('user', {
                method: 'PUT',
                accessToken: token,
                body: { password }
            });
            if (!resultadoSupabase.response.ok || !resultadoSupabase.data.email) {
                return res.status(resultadoSupabase.response.status === 429 ? 429 : 400).json({
                    error: mensajeErrorSupabase(resultadoSupabase.data, 'El enlace de recuperación no es válido o ya venció. Solicita uno nuevo.')
                });
            }
            const usuario = await authStore.findUserByEmail(String(resultadoSupabase.data.email).toLowerCase());
            if (usuario) await authStore.deleteUserSessions(usuario.id);
            clearSessionCookie(res);
            return res.json({ mensaje: 'La contraseña se actualizó. Inicia sesión con tu nueva contraseña.' });
        } catch (error) {
            console.error('Error actualizando la contraseña con Supabase:', error.message);
            return res.status(503).json({ error: 'No pudimos conectar con Supabase para actualizar la contraseña.' });
        }
    }
    const tokenHash = hashSessionToken(token);
    if (!tokenHash) {
        return res.status(400).json({ error: 'El enlace no es válido o ya venció. Solicita uno nuevo.' });
    }
    if (!esContrasenaSegura(password)) {
        return res.status(400).json({ error: 'La contraseña debe tener 8-128 caracteres e incluir mayúscula, minúscula, número y símbolo.' });
    }

    try {
        const passwordHash = await hashPassword(password);
        const restablecida = await authStore.consumePasswordReset(tokenHash, passwordHash);
        if (!restablecida) {
            return res.status(400).json({ error: 'El enlace no es válido o ya venció. Solicita uno nuevo.' });
        }
        clearSessionCookie(res);
        return res.json({ mensaje: 'Tu contraseña cambió. Ya puedes iniciar sesión con la nueva.' });
    } catch (error) {
        console.error('Error restableciendo la contraseña:', error.message);
        return res.status(500).json({ error: 'No se pudo cambiar la contraseña.' });
    }
});

app.get('/api/admin/usuarios', async (req, res) => {
    try {
        const usuario = await requiereRol(req, res, ['administrador']);
        if (!usuario) return;
        const usuarios = await authStore.listUsers();
        return res.json({ usuarios });
    } catch (error) {
        console.error('Error consultando usuarios:', error.message);
        return res.status(500).json({ error: 'No se pudieron consultar las cuentas.' });
    }
});

app.put('/api/admin/usuarios/:usuarioId/rol', async (req, res) => {
    const usuarioId = Number(req.params.usuarioId);
    const rol = typeof req.body?.rol === 'string' ? req.body.rol : '';
    const rolesPermitidos = new Set(['lector', 'editor', 'administrador']);
    if (!Number.isInteger(usuarioId) || usuarioId < 1) {
        return res.status(400).json({ error: 'El identificador de usuario no es válido.' });
    }
    if (!rolesPermitidos.has(rol)) {
        return res.status(400).json({ error: 'Selecciona un rol válido.' });
    }

    try {
        const administrador = await requiereRol(req, res, ['administrador']);
        if (!administrador) return;
        if (usuarioId === administrador.id && rol !== 'administrador') {
            return res.status(400).json({ error: 'No puedes retirar tu propio rol de administrador.' });
        }
        const resultado = await authStore.setUserRole(usuarioId, rol);
        if (!resultado.changes) {
            return res.status(404).json({ error: 'La cuenta no existe.' });
        }
        return res.json({ usuarioId, rol });
    } catch (error) {
        console.error('Error cambiando el rol:', error.message);
        return res.status(500).json({ error: 'No se pudo actualizar el rol.' });
    }
});

app.delete('/api/admin/usuarios/:usuarioId', async (req, res) => {
    const usuarioId = Number(req.params.usuarioId);
    if (!Number.isInteger(usuarioId) || usuarioId < 1) {
        return res.status(400).json({ error: 'El identificador de usuario no es válido.' });
    }

    try {
        const administrador = await requiereRol(req, res, ['administrador']);
        if (!administrador) return;
        if (usuarioId === administrador.id) {
            return res.status(400).json({ error: 'No puedes eliminar la cuenta de administrador que estás usando.' });
        }
        const resultado = await authStore.deleteUser(usuarioId);
        if (!resultado.changes) {
            return res.status(404).json({ error: 'La cuenta no existe.' });
        }
        return res.json({ usuarioId, deleted: true });
    } catch (error) {
        console.error('Error eliminando una cuenta:', error.message);
        return res.status(500).json({ error: 'No se pudo eliminar la cuenta.' });
    }
});

async function getCurrentUser(req) {
    const tokenHash = hashSessionToken(getSessionToken(req));
    if (!tokenHash) return null;
    return authStore.findSessionUser(tokenHash);
}

async function requiereRol(req, res, rolesPermitidos) {
    const usuario = await getCurrentUser(req);
    if (!usuario) {
        res.status(401).json({ error: 'Inicia sesión para acceder a esta sección.' });
        return null;
    }
    if (!rolesPermitidos.includes(usuario.rol)) {
        res.status(403).json({ error: 'No tienes permisos para realizar esta acción.' });
        return null;
    }
    return usuario;
}

app.get('/api/estanteria', async (req, res) => {
    try {
        const usuario = await getCurrentUser(req);
        if (!usuario) return res.status(401).json({ error: 'Inicia sesión para consultar tu estantería.' });
        const libros = await authStore.getShelf(usuario.id);
        return res.json({
            libros: libros.map(libro => ({
                libroId: libro.libro_id,
                estado: libro.estado,
                actualizado: libro.updated_at
            }))
        });
    } catch (error) {
        console.error('Error consultando la estantería:', error.message);
        return res.status(500).json({ error: 'No se pudo consultar tu estantería.' });
    }
});

app.put('/api/estanteria/:libroId', async (req, res) => {
    const libroId = Number(req.params.libroId);
    const estado = typeof req.body?.estado === 'string' ? req.body.estado : '';
    const estadosValidos = new Set(['por_leer', 'leyendo', 'leidos', 'favoritos']);

    if (!Number.isInteger(libroId) || libroId < 1) {
        return res.status(400).json({ error: 'El identificador del libro no es válido.' });
    }
    if (!estadosValidos.has(estado)) {
        return res.status(400).json({ error: 'Selecciona un estado de lectura válido.' });
    }

    try {
        const usuario = await getCurrentUser(req);
        if (!usuario) return res.status(401).json({ error: 'Inicia sesión para guardar libros.' });
        await authStore.setShelfEntry(usuario.id, libroId, estado);
        return res.json({ libroId, estado });
    } catch (error) {
        console.error('Error guardando un libro en la estantería:', error.message);
        return res.status(500).json({ error: 'No se pudo guardar el libro.' });
    }
});

app.delete('/api/estanteria/:libroId', async (req, res) => {
    const libroId = Number(req.params.libroId);
    if (!Number.isInteger(libroId) || libroId < 1) {
        return res.status(400).json({ error: 'El identificador del libro no es válido.' });
    }

    try {
        const usuario = await getCurrentUser(req);
        if (!usuario) return res.status(401).json({ error: 'Inicia sesión para quitar libros.' });
        await authStore.deleteShelfEntry(usuario.id, libroId);
        return res.status(204).end();
    } catch (error) {
        console.error('Error quitando un libro de la estantería:', error.message);
        return res.status(500).json({ error: 'No se pudo quitar el libro.' });
    }
});

async function libroExiste(libroId) {
    return Boolean(await authStore.getCatalogBook(libroId));
}

app.get('/api/libros/:libroId/resenas', async (req, res) => {
    const libroId = Number(req.params.libroId);
    if (!Number.isInteger(libroId) || libroId < 1) {
        return res.status(400).json({ error: 'El identificador del libro no es válido.' });
    }
    try {
        if (!(await libroExiste(libroId))) return res.status(404).json({ error: 'El libro no existe.' });
        const usuario = await getCurrentUser(req);
        const resenas = await authStore.getBookReviews(libroId);
        const puntuacion = await authStore.getBookRating(libroId);
        const propia = usuario ? await authStore.getUserReview(usuario.id, libroId) : null;
        return res.json({
            promedio: puntuacion.promedio,
            cantidad: puntuacion.cantidad,
            resenas: resenas.map(resena => ({
                usuarioId: resena.usuario_id,
                nombre: resena.nombre,
                puntuacion: resena.puntuacion,
                comentario: resena.comentario,
                impactoEmocional: resena.impacto_emocional,
                actualizado: resena.updated_at
            })),
            propia: propia ? {
                puntuacion: propia.puntuacion,
                comentario: propia.comentario,
                impactoEmocional: propia.impacto_emocional,
                actualizado: propia.updated_at
            } : null
        });
    } catch (error) {
        console.error('Error consultando reseñas:', error.message);
        return res.status(500).json({ error: 'No se pudieron consultar las reseñas.' });
    }
});

app.put('/api/libros/:libroId/resenas', async (req, res) => {
    const libroId = Number(req.params.libroId);
    const puntuacion = Number(req.body?.puntuacion);
    const comentario = typeof req.body?.comentario === 'string'
        ? req.body.comentario.trim()
        : '';
    const impactoEmocional = typeof req.body?.impactoEmocional === 'string'
        ? req.body.impactoEmocional.trim()
        : '';
    if (!Number.isInteger(libroId) || libroId < 1) {
        return res.status(400).json({ error: 'El identificador del libro no es válido.' });
    }
    if (!Number.isInteger(puntuacion) || puntuacion < 1 || puntuacion > 5) {
        return res.status(400).json({ error: 'La puntuación debe estar entre 1 y 5.' });
    }
    if (comentario.length < 1 || comentario.length > 600) {
        return res.status(400).json({ error: 'Escribe una reseña de entre 1 y 600 caracteres.' });
    }
    if (!/\p{L}/u.test(comentario)) {
        return res.status(400).json({ error: 'La reseña debe incluir texto con al menos una letra; no puede contener solo números o símbolos.' });
    }
    if (impactoEmocional.length > 120) {
        return res.status(400).json({ error: 'El impacto emocional no puede superar 120 caracteres.' });
    }
    if (impactoEmocional && !/\p{L}/u.test(impactoEmocional)) {
        return res.status(400).json({ error: 'El impacto emocional debe incluir al menos una letra.' });
    }
    try {
        const usuario = await getCurrentUser(req);
        if (!usuario) return res.status(401).json({ error: 'Inicia sesión para calificar y opinar.' });
        if (!(await libroExiste(libroId))) return res.status(404).json({ error: 'El libro no existe.' });
        await authStore.saveReview(usuario.id, libroId, puntuacion, comentario, impactoEmocional);
        return res.json({ libroId, puntuacion, comentario, impactoEmocional });
    } catch (error) {
        console.error('Error guardando la reseña:', error.message);
        return res.status(500).json({ error: 'No se pudo guardar la reseña.' });
    }
});

app.delete('/api/libros/:libroId/resenas', async (req, res) => {
    const libroId = Number(req.params.libroId);
    if (!Number.isInteger(libroId) || libroId < 1) {
        return res.status(400).json({ error: 'El identificador del libro no es válido.' });
    }
    try {
        const usuario = await getCurrentUser(req);
        if (!usuario) return res.status(401).json({ error: 'Inicia sesión para eliminar tu reseña.' });
        await authStore.deleteReview(usuario.id, libroId);
        return res.status(204).end();
    } catch (error) {
        console.error('Error eliminando la reseña:', error.message);
        return res.status(500).json({ error: 'No se pudo eliminar la reseña.' });
    }
});

app.get('/api/admin/resenas', async (req, res) => {
    try {
        const usuario = await requiereRol(req, res, ['administrador']);
        if (!usuario) return;
        const resenas = await authStore.listReviewsForModeration();
        return res.json({
            resenas: resenas.map(resena => ({
                usuarioId: resena.usuario_id,
                nombre: resena.nombre,
                libroId: resena.libro_id,
                libroTitulo: resena.libro_titulo,
                puntuacion: resena.puntuacion,
                comentario: resena.comentario,
                impactoEmocional: resena.impacto_emocional,
                visible: Boolean(resena.visible),
                actualizado: resena.updated_at
            }))
        });
    } catch (error) {
        console.error('Error consultando reseñas para moderación:', error.message);
        return res.status(500).json({ error: 'No se pudieron consultar las reseñas.' });
    }
});

app.put('/api/admin/resenas/:libroId/:usuarioId', async (req, res) => {
    const libroId = Number(req.params.libroId);
    const usuarioId = Number(req.params.usuarioId);
    if (typeof req.body?.visible !== 'boolean') {
        return res.status(400).json({ error: 'Indica si la reseña debe estar visible.' });
    }
    const visible = req.body.visible ? 1 : 0;
    if (!Number.isInteger(libroId) || !Number.isInteger(usuarioId)) {
        return res.status(400).json({ error: 'Los identificadores no son válidos.' });
    }
    try {
        const usuario = await requiereRol(req, res, ['administrador']);
        if (!usuario) return;
        const resultado = await authStore.setReviewVisibility(libroId, usuarioId, visible);
        if (!resultado.changes) return res.status(404).json({ error: 'La reseña no existe.' });
        return res.json({ libroId, usuarioId, visible: Boolean(visible) });
    } catch (error) {
        console.error('Error moderando la reseña:', error.message);
        return res.status(500).json({ error: 'No se pudo moderar la reseña.' });
    }
});

const schemaExplicaciones = {
    type: 'object',
    properties: {
        introduccion: { type: 'string' },
        recomendaciones: {
            type: 'array',
            items: {
                type: 'object',
                properties: {
                    id: { type: 'integer' },
                    explicacion: { type: 'string' }
                },
                required: ['id', 'explicacion']
            }
        }
    },
    required: ['introduccion', 'recomendaciones']
};

async function explicarConGemini(estadoActual, estadoDeseado, libros) {
    const { GoogleGenAI } = await import('@google/genai');
    const gemini = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
    const librosParaExplicar = libros.map(libro => ({
        id: libro.id,
        titulo: libro.titulo,
        autor: libro.autor,
        genero: libro.genero,
        animo: libro.animo,
        efecto: libro.efecto,
        intensidad: libro.intensidad,
        tropes: libro.tropes,
        sinopsis: String(libro.sinopsis || '').slice(0, 500),
        advertencias: libro.advertencias
    }));
    const respuesta = await gemini.interactions.create({
        model: process.env.GEMINI_MODEL || 'gemini-3.8-flash',
        input: [
            'Eres una bibliotecaria literaria cálida, sensible y con estética Dark Academia.',
            'Explica por qué estas obras podrían acompañar el estado emocional elegido.',
            'No diagnostiques ni prometas beneficios terapéuticos.',
            'Usa únicamente los datos proporcionados; no inventes sucesos, temas ni advertencias.',
            'Devuelve una explicación breve en español y una explicación de una frase para cada libro.',
            'Incluye exactamente los IDs recibidos, sin agregar ni cambiar libros.',
            `Estado actual: ${estadoActual}.`,
            `Emoción deseada: ${estadoDeseado}.`,
            `Libros candidatos: ${JSON.stringify(librosParaExplicar)}`
        ].join('\n'),
        response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: schemaExplicaciones
        }
    });

    if (typeof respuesta.output_text !== 'string' || respuesta.output_text.trim() === '') {
        throw new Error('Gemini devolvió una respuesta vacía.');
    }

    return JSON.parse(respuesta.output_text);
}

app.post('/api/recomendaciones', async (req, res) => {
    const { estadoActual, estadoDeseado } = req.body || {};
    if (!isValidRecommendationInput(estadoActual, estadoDeseado)) {
        return res.status(400).json({ error: 'Selecciona un estado actual y una emoción deseada válidos.' });
    }

    let catalogo;
    try {
        catalogo = await authStore.getCatalog();
    } catch (error) {
        console.error('Error leyendo el catálogo SQLite para el recomendador:', error.message);
        return res.status(500).json({ error: 'No se pudo cargar el catálogo de libros.' });
    }

    let candidatos;
    try {
        candidatos = await rankBooksWithTensorflow(catalogo, estadoActual, estadoDeseado);
    } catch (error) {
        console.error('Error calculando recomendaciones con TensorFlow:', error.message);
        return res.status(500).json({ error: 'No se pudieron calcular recomendaciones del catálogo.' });
    }

    const recomendacionesLocales = candidatos.map(libro => ({
        id: libro.id,
        explicacion: createLocalExplanation(libro, estadoActual, estadoDeseado)
    }));

    if (!process.env.GEMINI_API_KEY) {
        return res.json({
            fuente: 'tensorflow',
            introduccion: '',
            recomendaciones: recomendacionesLocales
        });
    }

    let explicacionIA;
    try {
        explicacionIA = await explicarConGemini(estadoActual, estadoDeseado, candidatos);
    } catch (error) {
        console.error('Error solicitando explicaciones a Gemini:', error.message);
        return res.json({
            fuente: 'tensorflow',
            introduccion: '',
            recomendaciones: recomendacionesLocales
        });
    }

    const idsPermitidos = new Set(candidatos.map(libro => libro.id));
    const idsRecibidos = new Set();
    const explicacionesValidas = new Map();
    if (
        explicacionIA &&
        typeof explicacionIA.introduccion === 'string' &&
        Array.isArray(explicacionIA.recomendaciones)
    ) {
        for (const recomendacion of explicacionIA.recomendaciones) {
            if (
                idsPermitidos.has(recomendacion.id) &&
                !idsRecibidos.has(recomendacion.id) &&
                typeof recomendacion.explicacion === 'string' &&
                recomendacion.explicacion.trim()
            ) {
                idsRecibidos.add(recomendacion.id);
                explicacionesValidas.set(recomendacion.id, recomendacion.explicacion.trim());
            }
        }
    }

    if (explicacionesValidas.size !== candidatos.length) {
        console.error('Gemini devolvió IDs o explicaciones incompletas para el recomendador.');
        return res.json({
            fuente: 'tensorflow',
            introduccion: '',
            recomendaciones: recomendacionesLocales
        });
    }

    return res.json({
        fuente: 'gemini',
        introduccion: explicacionIA.introduccion.trim(),
        recomendaciones: candidatos.map(libro => ({
            id: libro.id,
            explicacion: explicacionesValidas.get(libro.id)
        }))
    });
});

const PORT = process.env.PORT || 3001;
async function iniciarServidor() {
    const catalogoSemilla = JSON.parse(
        await fs.readFile(path.join(__dirname, 'libros.json'), 'utf8')
    );
    await authStore.initialize(catalogoSemilla);
    app.listen(PORT, '0.0.0.0', () => {
        console.log(`Servidor backend corriendo en http://localhost:${PORT}`);
    });
}

iniciarServidor().catch(error => {
    console.error('No se pudo inicializar la base de datos:', error);
    process.exitCode = 1;
});

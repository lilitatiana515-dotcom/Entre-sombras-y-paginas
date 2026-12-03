const express = require('express');
const fs = require('node:fs/promises');
const crypto = require('node:crypto');
const path = require('path');
require('dotenv').config();
const {
    SESSION_DURATION_MS,
    createAuthStore,
    createSessionToken,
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
    const clave = `${req.ip}:${ruta}`;
    const ahora = Date.now();
    const esRegistro = ruta.includes('register');
    const esSolicitudRestablecimiento = ruta.endsWith('/forgot-password');
    const esConfiguracionMfaCorreo = ruta.includes('/mfa/email/');
    const limite = esRegistro ? 10 : esSolicitudRestablecimiento || esConfiguracionMfaCorreo ? 5 : 20;
    const ventana = esRegistro ? 60 * 60 * 1000 : 15 * 60 * 1000;
    let intento = intentosPorRuta.get(clave);
    if (!intento || intento.reiniciaEn <= ahora) {
        intento = { cantidad: 0, reiniciaEn: ahora + ventana };
    }
    intento.cantidad += 1;
    intentosPorRuta.set(clave, intento);
    if (intento.cantidad > limite) {
        return res.status(429).json({
            error: 'Demasiados intentos. Espera antes de volver a intentarlo.'
        });
    }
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
    return /^\p{L}\p{M}*(?:[ '\u2019-]\p{L}\p{M}*)*$/u.test(nombre);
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
    if (password.length < 8 || password.length > 128) {
        return res.status(400).json({ error: 'La contraseña debe tener entre 8 y 128 caracteres.' });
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

app.post('/api/auth/login', (req, res, next) => limitarIntentos(req, res, next), async (req, res) => {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (!esCorreoValido(email) || password.length < 1 || password.length > 128) {
        return res.status(400).json({ error: 'Escribe tu correo y contraseña.' });
    }

    try {
        const usuario = await authStore.findUserByEmail(email);
        if (!usuario || !(await verifyPassword(password, usuario.password_hash))) {
            return res.status(401).json({ error: 'El correo o la contraseña no coinciden.' });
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
        if (!datosMfa || !(await verifyPassword(password, datosMfa.password_hash))) {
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
        if (!datosMfa?.mfa_enabled || !datosMfa.mfa_email_enabled || !(await verifyPassword(password, datosMfa.password_hash))) {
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
        if (!datosMfa || !(await verifyPassword(password, datosMfa.password_hash))) {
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
        if (!datosMfa?.mfa_enabled || !(await verifyPassword(password, datosMfa.password_hash))) {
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
    const resend = getResendConfiguration();
    if (!resend) {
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
        const resetUrl = new URL('/', resend.baseUrl);
        resetUrl.hash = `restablecer?token=${encodeURIComponent(token)}`;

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
    const tokenHash = hashSessionToken(token);
    if (!tokenHash) {
        return res.status(400).json({ error: 'El enlace no es válido o ya venció. Solicita uno nuevo.' });
    }
    if (password.length < 8 || password.length > 128) {
        return res.status(400).json({ error: 'La contraseña debe tener entre 8 y 128 caracteres.' });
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
    if (impactoEmocional.length < 1 || impactoEmocional.length > 120) {
        return res.status(400).json({ error: 'Describe el impacto emocional en 1-120 caracteres.' });
    }
    if (!/\p{L}/u.test(impactoEmocional)) {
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

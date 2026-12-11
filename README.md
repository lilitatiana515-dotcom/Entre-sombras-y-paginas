# Entre Sombras y Páginas

## Iniciar el proyecto

1. Instala las dependencias con `npm install`.
2. Copia `.env.example` como `.env` y agrega tu clave de Gemini en `GEMINI_API_KEY`.
3. Inicia el servidor con `npm start` y abre `http://localhost:3001`.

En PowerShell, copia el archivo de configuración así:

```powershell
Copy-Item .env.example .env
```

No publiques ni compartas el archivo `.env`; la clave se utiliza únicamente en el servidor.

## Recomendador emocional

TensorFlow.js ordena las obras comparando las etiquetas de ánimo y efecto del catálogo. Gemini genera una explicación personalizada cuando `GEMINI_API_KEY` está configurada. Si Gemini no está disponible, el sitio muestra las coincidencias del catálogo sin una explicación generada.

La paleta de la página cambia suavemente según el ánimo inicial seleccionado y adopta el tema del estado emocional deseado cuando se muestran recomendaciones.

Al usar Gemini se envían a Google los dos estados emocionales elegidos y los datos resumidos de las obras candidatas. No incluyas información personal.

`GEMINI_MODEL` permite cambiar el modelo; por defecto se usa `gemini-3.8-flash`.

## Cuentas

El servidor crea las tablas de usuarios y sesiones en `database.db` al iniciar, sin borrar la tabla `libros` existente. El nombre solo admite letras, espacios, apóstrofes y guiones. Las cuentas, roles, estanterías, reseñas y sesiones de la aplicación continúan en SQLite.

### Registro y confirmación con Firebase Authentication

1. En Firebase Console crea o selecciona un proyecto y abre **Authentication → Sign-in method**.
2. Activa **Email/Password** y guarda el cambio.
3. En **Authentication → Settings → Authorized domains**, agrega `localhost` para desarrollo y el dominio público de la web cuando la publiques.
4. En **Project settings → General → Your apps**, registra una aplicación web y copia su **Web API Key**.
5. En `.env`, configura `AUTH_PROVIDER=firebase`, `FIREBASE_API_KEY` y `APP_BASE_URL=http://localhost:3001`. Reinicia `npm start` después de guardar.

Firebase Authentication envía los enlaces de confirmación y recuperación con sus plantillas integradas; el proyecto no necesita contraseñas de Gmail ni SMTP propio. El enlace confirma la dirección antes de permitir el inicio de sesión. La persona elige su propia contraseña durante el registro y Firebase la almacena de forma segura.

Firebase gestiona las credenciales y el correo. SQLite sigue guardando nombres, roles, géneros favoritos, MFA, estanterías y reseñas. Los datos iniciales del registro quedan pendientes hasta que la persona confirma su correo; al iniciar sesión por primera vez, el servidor vincula la identidad Firebase con el perfil SQLite del mismo correo y conserva sus datos. Las cuentas de autenticación de Supabase no se transfieren: cada persona deberá registrarse en Firebase con el mismo correo y una contraseña nueva para recuperar su perfil existente.

`AUTH_DATABASE_PATH` puede definir una ruta distinta para la base de datos. En producción, configura `APP_BASE_URL` con la dirección HTTPS pública y agrega ese dominio a los dominios autorizados de Firebase. La sesión de la aplicación se mantiene en una cookie HttpOnly durante 7 días; Firebase valida correo y contraseña, mientras el servidor de la aplicación controla los roles. Los usuarios autenticados pueden guardar libros en Por leer, Leyendo, Leídos o Favoritos; estos datos se conservan en SQLite.

Los roles disponibles son `lector`, `editor` y `administrador`. Para asignar administradores, configura `ADMIN_EMAIL` con el correo que debe recibir ese rol. Los editores pueden modificar fichas del catálogo y los administradores también pueden eliminarlas y gestionar roles desde el panel de administración. La propia cuenta de administrador no puede quitarse ese rol desde el panel.

Desde “Mi cuenta”, los usuarios pueden activar MFA con un código de un solo uso enviado al correo registrado; las cuentas que ya usan una app TOTP pueden seguir utilizándola. Para habilitar el MFA por correo configura `MFA_ENCRYPTION_KEY`, `RESEND_API_KEY`, un remitente verificado en `EMAIL_FROM` y `APP_BASE_URL`. Genera la clave con `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`; guárdala como variable privada del entorno del servidor, nunca en Git. Los códigos vencen y tienen un límite de intentos. El alta muestra ocho códigos de recuperación de un solo uso; cada usuario debe guardarlos porque no se vuelven a mostrar.

En el plan gratuito de Render, el disco del servicio no es persistente. Este proyecto guarda las cuentas y los factores MFA en SQLite, así que una recreación del servicio puede borrar esos datos; no uses esta configuración para cuentas que necesiten conservación garantizada hasta mover SQLite a almacenamiento persistente.

La recuperación usa el correo de Firebase y su enlace de un solo uso. Las respuestas no revelan si un correo está registrado. El MFA por correo sigue usando Resend como segundo factor independiente; no comparte las plantillas de Firebase.

Los lectores autenticados pueden guardar una puntuación, una reseña y el impacto emocional que les dejó cada obra. Las reseñas visibles alimentan el promedio público; los administradores pueden consultarlas y cambiar su visibilidad desde el panel de moderación.

El servidor añade cabeceras básicas de seguridad y limita intentos repetidos de registro e inicio de sesión. En despliegues públicos debe ejecutarse mediante HTTPS y configurar variables de entorno fuera del repositorio.

## Catálogo

Al iniciar, el servidor importa `libros.json` en `catalogo_libros` solo si la tabla aún está vacía. Después SQLite es la fuente de verdad: catálogo, administración, recomendador y minijuego consultan `/api/libros`; los cambios del panel se guardan en la base de datos. Conserva `libros.json` como copia inicial para instalaciones nuevas.

El catálogo permite filtrar por género, trope e intensidad. Se añadieron años de primera publicación cuando el título y el autor pudieron verificarse en [Open Library](https://openlibrary.org/) y, cuando había registro, contrastarse con [Wikidata](https://www.wikidata.org/). Las fichas sin coincidencia bibliográfica fiable conservan el año vacío y muestran “No especificado”; se pueden completar desde el formulario administrativo.

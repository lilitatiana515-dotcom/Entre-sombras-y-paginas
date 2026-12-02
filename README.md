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

El servidor crea las tablas de usuarios y sesiones en `database.db` al iniciar, sin borrar la tabla `libros` existente. El registro solicita nombre, correo y una contraseña de al menos 8 caracteres; las contraseñas se guardan usando scrypt y la sesión se mantiene en una cookie HttpOnly durante 7 días.

`AUTH_DATABASE_PATH` puede definir una ruta distinta para la base de datos. En producción, sirve el sitio mediante HTTPS. Los usuarios autenticados pueden guardar libros en Por leer, Leyendo, Leídos o Favoritos; estos datos se conservan en SQLite.

Los roles disponibles son `lector`, `editor` y `administrador`. Para asignar administradores al registrar una cuenta, configura `ADMIN_EMAIL` con el correo que debe recibir ese rol. Los editores pueden modificar fichas del catálogo y los administradores también pueden eliminarlas y gestionar roles desde el panel de administración. La propia cuenta de administrador no puede quitarse ese rol desde el panel.

Cada usuario puede activar MFA desde “Mi cuenta” con una app autenticadora compatible con TOTP. Para cifrar la clave compartida, configura `MFA_ENCRYPTION_KEY` con una clave aleatoria de 32 bytes en hexadecimal. Puedes generar una con `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`; guárdala como variable privada del entorno del servidor, nunca en Git. En Render, añade esa variable desde la configuración del servicio antes de que los usuarios activen MFA. Si se pierde o cambia, las cuentas que ya tengan MFA activado no podrán verificar sus códigos. El alta muestra ocho códigos de recuperación de un solo uso; el usuario debe guardarlos porque no se vuelven a mostrar.

En el plan gratuito de Render, el disco del servicio no es persistente. Este proyecto guarda las cuentas y los factores MFA en SQLite, así que una recreación del servicio puede borrar esos datos; no uses esta configuración para cuentas que necesiten conservación garantizada hasta mover SQLite a almacenamiento persistente.

La recuperación de contraseña envía un enlace de un solo uso por Resend. Configura `RESEND_API_KEY`, un remitente verificado en `EMAIL_FROM` y la URL pública del sitio en `APP_BASE_URL`; los enlaces vencen en una hora y al cambiar la contraseña se cierran las sesiones existentes. La respuesta no revela si un correo está registrado. No pongas la clave de Resend en el código ni la compartas.

Los lectores autenticados pueden guardar una puntuación, una reseña y el impacto emocional que les dejó cada obra. Las reseñas visibles alimentan el promedio público; los administradores pueden consultarlas y cambiar su visibilidad desde el panel de moderación.

El servidor añade cabeceras básicas de seguridad y limita intentos repetidos de registro e inicio de sesión. En despliegues públicos debe ejecutarse mediante HTTPS y configurar variables de entorno fuera del repositorio.

## Catálogo

Al iniciar, el servidor importa `libros.json` en `catalogo_libros` solo si la tabla aún está vacía. Después SQLite es la fuente de verdad: catálogo, administración, recomendador y minijuego consultan `/api/libros`; los cambios del panel se guardan en la base de datos. Conserva `libros.json` como copia inicial para instalaciones nuevas.

El catálogo permite filtrar por género, trope e intensidad. Se añadieron años de primera publicación cuando el título y el autor pudieron verificarse en [Open Library](https://openlibrary.org/) y, cuando había registro, contrastarse con [Wikidata](https://www.wikidata.org/). Las fichas sin coincidencia bibliográfica fiable conservan el año vacío y muestran “No especificado”; se pueden completar desde el formulario administrativo.

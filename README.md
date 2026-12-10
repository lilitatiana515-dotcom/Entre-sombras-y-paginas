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

### Confirmación de correo con Supabase Auth

Para usar Supabase Auth en local, configura `SUPABASE_URL` y `SUPABASE_PUBLISHABLE_KEY` en `.env`, habilita la confirmación de correo en Authentication y agrega `http://localhost:3001` a las URL permitidas de Auth. Mantén `APP_BASE_URL=http://localhost:3001`. Usa solamente la publishable key; no pongas una `service_role` o secret key en el proyecto.

Con esas variables, el registro envía el correo de confirmación, el inicio de sesión rechaza cuentas sin confirmar y la recuperación de contraseña usa el enlace de Supabase. Los roles y datos ya guardados en SQLite se conservan y se vinculan cuando la cuenta confirmada inicia sesión con el mismo correo. Si Supabase no está configurado, el modo local anterior sigue disponible; en desarrollo, la recuperación muestra un enlace local de un solo uso en pantalla.

El remitente de prueba de Supabase solo envía a direcciones del equipo y limita el envío a 2 correos por hora. Para confirmar cuentas de otras personas, configura SMTP personalizado en Supabase Auth; también permite cambiar ese límite. En cualquier entorno, el correo de confirmación depende de que Auth tenga habilitado “Confirm email”.

`AUTH_DATABASE_PATH` puede definir una ruta distinta para la base de datos. En producción, sirve el sitio mediante HTTPS. La sesión de la aplicación se mantiene en una cookie HttpOnly durante 7 días; Supabase valida correo y contraseña, mientras el servidor de la aplicación controla los roles. Los usuarios autenticados pueden guardar libros en Por leer, Leyendo, Leídos o Favoritos; estos datos se conservan en SQLite.

Los roles disponibles son `lector`, `editor` y `administrador`. Para asignar administradores, configura `ADMIN_EMAIL` con el correo que debe recibir ese rol. Los editores pueden modificar fichas del catálogo y los administradores también pueden eliminarlas y gestionar roles desde el panel de administración. La propia cuenta de administrador no puede quitarse ese rol desde el panel.

Desde “Mi cuenta”, los usuarios pueden activar MFA con un código de un solo uso enviado al correo registrado; las cuentas que ya usan una app TOTP pueden seguir utilizándola. Para habilitar el MFA por correo configura `MFA_ENCRYPTION_KEY`, `RESEND_API_KEY`, un remitente verificado en `EMAIL_FROM` y `APP_BASE_URL`. Genera la clave con `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`; guárdala como variable privada del entorno del servidor, nunca en Git. Los códigos vencen y tienen un límite de intentos. El alta muestra ocho códigos de recuperación de un solo uso; cada usuario debe guardarlos porque no se vuelven a mostrar.

En el plan gratuito de Render, el disco del servicio no es persistente. Este proyecto guarda las cuentas y los factores MFA en SQLite, así que una recreación del servicio puede borrar esos datos; no uses esta configuración para cuentas que necesiten conservación garantizada hasta mover SQLite a almacenamiento persistente.

Con Supabase configurado, la recuperación usa su correo y su enlace de un solo uso; actualiza la contraseña de Auth y cierra las sesiones de la aplicación. En el modo local anterior, configura `RESEND_API_KEY`, un remitente verificado en `EMAIL_FROM` y `APP_BASE_URL` para enviar el enlace por correo; si no hay servicio de correo, localhost muestra un enlace de desarrollo. Las respuestas no revelan si un correo está registrado. No pongas claves de Resend en el código ni las compartas.

Los lectores autenticados pueden guardar una puntuación, una reseña y el impacto emocional que les dejó cada obra. Las reseñas visibles alimentan el promedio público; los administradores pueden consultarlas y cambiar su visibilidad desde el panel de moderación.

El servidor añade cabeceras básicas de seguridad y limita intentos repetidos de registro e inicio de sesión. En despliegues públicos debe ejecutarse mediante HTTPS y configurar variables de entorno fuera del repositorio.

## Catálogo

Al iniciar, el servidor importa `libros.json` en `catalogo_libros` solo si la tabla aún está vacía. Después SQLite es la fuente de verdad: catálogo, administración, recomendador y minijuego consultan `/api/libros`; los cambios del panel se guardan en la base de datos. Conserva `libros.json` como copia inicial para instalaciones nuevas.

El catálogo permite filtrar por género, trope e intensidad. Se añadieron años de primera publicación cuando el título y el autor pudieron verificarse en [Open Library](https://openlibrary.org/) y, cuando había registro, contrastarse con [Wikidata](https://www.wikidata.org/). Las fichas sin coincidencia bibliográfica fiable conservan el año vacío y muestran “No especificado”; se pueden completar desde el formulario administrativo.

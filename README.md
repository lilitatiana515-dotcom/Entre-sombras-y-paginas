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

Al usar Gemini se envían a Google los dos estados emocionales elegidos y los datos resumidos de las obras candidatas. No incluyas información personal.

`GEMINI_MODEL` permite cambiar el modelo; por defecto se usa `gemini-3.8-flash`.

## Cuentas

El servidor crea las tablas de usuarios y sesiones en `database.db` al iniciar, sin borrar la tabla `libros` existente. El registro solicita nombre, correo y una contraseña de al menos 8 caracteres; las contraseñas se guardan usando scrypt y la sesión se mantiene en una cookie HttpOnly durante 7 días.

`AUTH_DATABASE_PATH` puede definir una ruta distinta para la base de datos. En producción, sirve el sitio mediante HTTPS. Los usuarios autenticados pueden guardar libros en Por leer, Leyendo, Leídos o Favoritos; estos datos se conservan en SQLite.

Los roles disponibles son `lector`, `editor` y `administrador`. Para asignar administradores al registrar una cuenta, configura `ADMIN_EMAIL` con el correo que debe recibir ese rol. Los editores pueden modificar fichas del catálogo y los administradores también pueden eliminarlas y gestionar roles.

Los lectores autenticados pueden guardar una puntuación y una reseña por obra. Las reseñas visibles alimentan el promedio público y los administradores pueden ocultarlas desde la API de moderación.

El servidor añade cabeceras básicas de seguridad y limita intentos repetidos de registro e inicio de sesión. En despliegues públicos debe ejecutarse mediante HTTPS y configurar variables de entorno fuera del repositorio.

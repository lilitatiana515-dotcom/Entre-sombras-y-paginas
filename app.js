let librosDB = [];
let estanteria = [];
let estadosEstanteria = {};
let cuentaAutenticada = null;
let generosPreferidosActivos = [];
let mostrarCatalogoCompleto = true;
let metodoDesafioMfa = "email";
let fichaLibroActualId = null;
let appToastTimer = null;
let restablecimientoUsaSupabase = false;
let restablecimientoUsaFirebase = false;

// Referencias DOM
const gridCatalogo = document.getElementById("gridCatalogo");
const gridEstanteria = document.getElementById("gridEstanteria");
const countEstanteria = document.getElementById("countEstanteria");
const contadorLibros = document.getElementById("contadorLibros");
const buscador = document.getElementById("buscador");
const filtroGenero = document.getElementById("filtroGenero");
const filtroTrope = document.getElementById("filtroTrope");
const filtroIntensidad = document.getElementById("filtroIntensidad");
const registerFavoriteGenres = document.getElementById("registerFavoriteGenres");
const accountFavoriteGenresForm = document.getElementById("accountFavoriteGenresForm");
const accountFavoriteGenresChoices = document.getElementById("accountFavoriteGenresChoices");
const accountFavoriteGenresStatus = document.getElementById("accountFavoriteGenresStatus");
const editAccountGenresButton = document.getElementById("editAccountGenresButton");
const catalogoSection = document.getElementById("catalogo");
const showFullCatalogButton = document.getElementById("showFullCatalogButton");
const preferredGenresNote = document.getElementById("preferredGenresNote");
const preferredGenresText = document.getElementById("preferredGenresText");
const estadoRecomendador = document.getElementById("estadoRecomendador");
const animoActualSelect = document.getElementById("animoActual");
const animoDeseadoSelect = document.getElementById("animoDeseado");
const accountForms = document.getElementById("accountForms");
const accountSignedIn = document.getElementById("accountSignedIn");
const accountStatus = document.getElementById("accountStatus");
const appToast = document.getElementById("appToast");
const accountNavLink = document.getElementById("accountNavLink");
const accountDialog = document.getElementById("accountDialog");
const closeAccountDialog = document.getElementById("closeAccountDialog");
const loginForm = document.getElementById("loginForm");
const mfaLoginForm = document.getElementById("mfaLoginForm");
const registerForm = document.getElementById("registerForm");
const resendConfirmationButton = document.getElementById("resendConfirmationButton");
const forgotPasswordForm = document.getElementById("forgotPasswordForm");
const passwordResetForm = document.getElementById("passwordResetForm");
const loginTab = document.getElementById("loginTab");
const registerTab = document.getElementById("registerTab");
const modalLibro = document.getElementById("modalLibro");
const detalleLibroContenido = document.getElementById("detalleLibroContenido");
const cerrarModal = document.getElementById("cerrarModal");
const filtroEstanteria = document.getElementById("filtroEstanteria");
const adminNavLink = document.getElementById("adminNavLink");
const adminSection = document.getElementById("administracion");
const adminStatus = document.getElementById("adminStatus");
const adminBookForm = document.getElementById("adminBookForm");
const adminCatalog = document.getElementById("adminCatalog");
const adminUsersSection = document.getElementById("adminUsersSection");
const adminUsersStatus = document.getElementById("adminUsersStatus");
const adminUsersList = document.getElementById("adminUsersList");
const adminReviewsSection = document.getElementById("adminReviewsSection");
const adminReviewsStatus = document.getElementById("adminReviewsStatus");
const adminReviewsList = document.getElementById("adminReviewsList");
const temasPorAnimoActual = {
  Triste: "theme-melancholy",
  Ansioso: "theme-anxious",
  Nostálgico: "theme-nostalgic",
  Aburrido: "theme-restless"
};
const temasPorAnimoFinal = {
  Reconfortado: "theme-comforted",
  Esperanzado: "theme-uplifted",
  Intrigado: "theme-intrigued",
  Empoderado: "theme-empowered"
};
const clasesTema = [...new Set([
  ...Object.values(temasPorAnimoActual),
  ...Object.values(temasPorAnimoFinal)
])];
const rolesCuenta = {
  lector: { etiqueta: "Lector", clase: "lector" },
  editor: { etiqueta: "Editor", clase: "editor" },
  administrador: { etiqueta: "Administrador", clase: "administrador" }
};
const casosDeUsoPorRol = {
  lector: {
    introduccion: "Usa las herramientas de lectura de tu cuenta.",
    acciones: [
      { titulo: "Recomendador emocional con IA", detalle: "Encuentra historias según cómo te sientes y cómo quieres terminar.", enlace: "#recomendador", accion: "Abrir recomendador" },
      { titulo: "Calificar y reseñar libros", detalle: "Comparte tu puntuación, opinión breve e impacto emocional.", enlace: "#catalogo", accion: "Explorar libros" },
      { titulo: "Listas personales de lectura", detalle: "Guarda libros y organízalos por leer, leyendo, leídos o favoritos.", enlace: "#estanteria", accion: "Abrir estantería" }
    ]
  },
  editor: {
    introduccion: "Gestiona el contenido editorial del catálogo.",
    acciones: [
      { titulo: "Registrar y actualizar fichas", detalle: "Añade nuevos libros y edita la información existente.", enlace: "#adminBookForm", accion: "Abrir editor de catálogo" },
      { titulo: "Clasificar lecturas", detalle: "Organiza tropes y escalas de intensidad.", enlace: "#adminTropes", accion: "Clasificar un libro" },
      { titulo: "Advertencias e impacto", detalle: "Añade advertencias de contenido e impacto emocional.", enlace: "#adminWarnings", accion: "Editar advertencias" }
    ]
  },
  administrador: {
    introduccion: "Administra las cuentas, la comunidad y el catálogo.",
    acciones: [
      { titulo: "Usuarios y roles", detalle: "Consulta las cuentas y asigna lector, editor o administrador.", enlace: "#adminUsersSection", accion: "Gestionar usuarios" },
      { titulo: "Opiniones y reseñas", detalle: "Revisa las publicaciones y controla su visibilidad.", enlace: "#adminReviewsSection", accion: "Moderar reseñas" },
      { titulo: "Configuración del catálogo", detalle: "Administra las fichas generales y su información editorial.", enlace: "#adminBookForm", accion: "Administrar catálogo" }
    ]
  }
};
let elementoConFocoPrevio = null;
let overflowBodyPrevio = "";
let tokenRestablecimiento = "";
let tokenDesafioMfa = "";

function aplicarTema(claseTema) {
  document.body.classList.remove(...clasesTema);
  if (claseTema) document.body.classList.add(claseTema);
}

animoActualSelect.addEventListener("change", () => {
  aplicarTema(temasPorAnimoActual[animoActualSelect.value] || null);
});
const titulosAlternativosPortada = {
  "El olvido más dulce": "The Sweetest Oblivion",
  "The Ritual": "The Ritual: A Dark College Romance",
  "La hipótesis del amor": "The Love Hypothesis",
  "La Ciudad de los Vientos (Mile High)": "Mile High",
  "Rojo, blanco y sangre azul": "Red, White & Royal Blue",
  "Una corte de rosas y espinas": "A Court of Thorns and Roses",
  "Alas de sangre": "Fourth Wing",
  "Seis de cuervos": "Six of Crows",
  "El reino de los malvados": "Kingdom of the Wicked",
  "Una magia más oscura": "A Darker Shade of Magic",
  "Una herencia en juego": "The Inheritance Games",
  "La paciente silenciosa": "The Silent Patient",
  "Asesinato para principiantes": "A Good Girl's Guide to Murder",
  "Si fuéramos villanos": "If We Were Villains",
  "Los seis de Atlas": "The Atlas Six",
  "La novena casa": "Ninth House",
  "Rey de la ira": "King of Wrath",
  "La química del amor": "Love on the Brain",
  "Jaque mate al amor": "Check & Mate",
  "Una corte de niebla y furia": "A Court of Mist and Fury",
  "Trono de cristal": "Throne of Glass",
  "Ciudad Medialuna": "House of Earth and Blood",
  "Alas de hierro": "Iron Flame",
  "Alas de ónix": "Onyx Storm",
  "Sombra y hueso": "Shadow and Bone",
  "El príncipe cruel": "The Cruel Prince",
  "De sangre y cenizas": "From Blood and Ash",
  "El nombre del viento": "The Name of the Wind",
  "Nacidos de la bruma: El imperio final": "The Final Empire",
  "El archivo de las tormentas: El camino de los reyes": "The Way of Kings",
  "La canción de Aquiles": "The Song of Achilles",
  "Érase una vez un corazón roto": "Once Upon a Broken Heart",
  "Los hermanos Hawthorne": "The Brothers Hawthorne",
  "La pareja de al lado": "The Couple Next Door",
  "La chica del tren": "The Girl on the Train",
  "Perdida": "Gone Girl",
  "Heridas abiertas": "Sharp Objects",
  "La asistenta": "The Housemaid",
  "El psicoanalista": "The Analyst",
  "La verdad sobre el caso Harry Quebert": "The Truth About the Harry Quebert Affair",
  "El club del crimen de los jueves": "The Thursday Murder Club",
  "Diez negritos": "And Then There Were None",
  "Asesinato en el Orient Express": "Murder on the Orient Express",
  "La sombra del viento": "The Shadow of the Wind",
  "El jilguero": "The Goldfinch",
  "Una educación mortal": "A Deadly Education",
  "Acoso en las aulas (The Maidens)": "The Maidens",
  "La sociedad de los poetas muertos": "Dead Poets Society",
  "El retrato de Dorian Gray": "The Picture of Dorian Gray",
  "La historiadora": "The Historian",
  "El club Dante": "The Dante Club"
};
const portadasOpenLibraryPorTitulo = {
  "El secreto": 744854,
  "La lectura del verano": 9426296,
  "Gente que conocemos en vacaciones": 10476782,
  "Mejor que en las películas": 11182600,
  "La puerta de los diez mil": 14357966,
  "La lección": 23132,
  "Vicious (Una obsesión perversa)": 7410937,
  "El mentalista": 12619367
};
const portadasLocalesPorTitulo = {
  "Babel": "Babel.jpg",
  "Bound by Honor": "Bound by Honor.jpg",
  "Circe": "Circe.jpg",
  "Corrupt": "Corrupt.jpg",
  "De sangre y cenizas": "De sangre y cenizas.jpg",
  "Den of Vipers": "Den of Vipers.jpg",
  "Diez negritos": "Diez negritos.jpg",
  "Does It Hurt?": "Does It Hurt.jpg",
  "El archivo de las tormentas: El camino de los reyes": "El archivo de las tormentas.jpg",
  "El príncipe cruel": "El príncipe cruel.jpg",
  "Credence": "Credence.jpg",
  "Farsa de amor a la española": "Farsasdeamor.jpg",
  "Frankenstein": "Frankenstein.jpg",
  "La hipótesis del amor": "hipotesis_del_amor.jpg",
  "Hooked": "Hooked.jpg",
  "Los señores de la muerte": "inmortalidad.jpg",
  "La pareja de al lado": "La pareja de al lado.jpg",
  "La química del amor": "La química del amor.jpg",
  "La sociedad de los poetas muertos": "La sociedad de los poetas muertosjpg.jpg",
  "La novena casa": "lanovenacasa.jpg",
  "La lista de invitados": "La_Lista_de_invitado.jpg",
  "Muerte en la nieve": "muerteenlanievejpg.jpg",
  "Nacidos de la bruma: El imperio final": "Nacidos de la bruma.jpg",
  "Punk 57": "punk57.jpg",
  "Scarred": "Scarred.jpg",
  "Si fuéramos villanos": "sifueravillanosjpg.jpg",
  "The Sinner": "sinner.jpg",
  "Sombra y hueso": "Sombra y hueso.jpg",
  "The Right Move": "The Right Move.jpg",
  "The Ritual": "The_Ritualjpg.jpg",
  "Twisted Games": "Twisted Games.jpg",
  "Twisted Love": "twisted_Love.jpg",
  "Una corte de rosas y espinas": "Una corte de rosas y espinasjpg.jpg",
  "Verity": "Verity.jpg"
};

// Menú Hamburguesa Móvil
document.getElementById("menuToggle").addEventListener("click", () => {
  document.getElementById("navLinks").classList.toggle("open");
});

// Cargar libros desde el catálogo SQLite del servidor
async function cargarCatalogo() {
  try {
    const respuesta = await fetch("/api/libros");
    if (!respuesta.ok) throw new Error("No se pudo consultar el catálogo.");
    librosDB = await respuesta.json();
    actualizarFiltroGeneros();
    actualizarFiltroTropes();
    if (!accountFavoriteGenresForm.hidden) renderizarEditorGenerosCuenta();
    contadorLibros.textContent = `${librosDB.length} obras disponibles`;
    actualizarAvisoGeneros();
    aplicarFiltros();
    actualizarEstanteria();
  } catch (error) {
    console.error("Error cargando el catálogo:", error);
    contadorLibros.textContent = "Error de carga";
    gridCatalogo.innerHTML = `<p>No pudimos cargar el catálogo. Comprueba que el servidor esté iniciado e inténtalo de nuevo.</p>`;
  }
}

// Renderizar Tarjetas
function obtenerFuentesPortada(libro) {
  const tituloPortada = titulosAlternativosPortada[libro.titulo] || libro.titulo;
  const portadaOpenLibraryId = portadasOpenLibraryPorTitulo[libro.titulo];
  const urlRemota = portadaOpenLibraryId
    ? `https://covers.openlibrary.org/b/id/${portadaOpenLibraryId}-M.jpg?default=false`
    : `https://covers.openlibrary.org/b/title/${encodeURIComponent(tituloPortada)}-M.jpg?default=false`;
  const portadaLocal = portadasLocalesPorTitulo[libro.titulo];
  const url = portadaLocal
    ? `imagenes/${encodeURIComponent(portadaLocal)}`
    : urlRemota;
  return { url, urlRemota, tienePortadaLocal: Boolean(portadaLocal) };
}

function crearImagenPortadaHTML(libro, clase = "", carga = "lazy") {
  const { url, urlRemota, tienePortadaLocal } = obtenerFuentesPortada(libro);
  return `
    <img
      ${clase ? `class="${clase}"` : ""}
      src="${url}"
      ${tienePortadaLocal ? `data-fallback-src="${urlRemota}"` : ""}
      alt="Portada de ${escaparHTML(libro.titulo)}"
      loading="${carga}"
      onload="if (this.naturalWidth <= 1 || this.naturalHeight <= 1) { if (this.dataset.fallbackSrc) { const fallback = this.dataset.fallbackSrc; this.dataset.fallbackSrc = ''; this.src = fallback; } else { this.hidden = true; this.nextElementSibling.hidden = false; } } else { this.nextElementSibling.hidden = true; }"
      onerror="if (this.dataset.fallbackSrc) { const fallback = this.dataset.fallbackSrc; this.dataset.fallbackSrc = ''; this.src = fallback; } else { this.hidden = true; this.nextElementSibling.hidden = false; }"
    >
  `;
}

function crearTarjetaHTML(libro, esEstanteria = false, explicacion = "", cargaPortada = "lazy") {
  const estrellas = "★".repeat(libro.intensidad) + "☆".repeat(5 - libro.intensidad);
  const explicacionHTML = explicacion
    ? `<p class="recommendation-reason"><strong>Por qué podría encajarte:</strong> ${escaparHTML(explicacion)}</p>`
    : "";
  return `
    <article class="card-libro">
      <button
        class="card-cover-button"
        type="button"
        aria-label="Abrir ficha de ${escaparHTML(libro.titulo)}"
        aria-haspopup="dialog"
        onclick="verDetalle(${libro.id})"
      >
        <div class="card-cover">
          ${crearImagenPortadaHTML(libro, "", cargaPortada)}
          <span>${escaparHTML(libro.titulo)}</span>
        </div>
      </button>
      <div class="card-body">
        <span class="badge-genero">${escaparHTML(libro.genero)}</span>
        <h3 class="card-title">${escaparHTML(libro.titulo)}</h3>
        <p class="card-author">${escaparHTML(libro.autor)} · Ritmo: ${escaparHTML(libro.ritmo || "No especificado")}</p>
        ${explicacionHTML}
        <p class="intensidad-tag">Intensidad: ${estrellas}</p>
        <div class="card-actions">
          <button class="btn-secondary" onclick="verDetalle(${libro.id})">Ver ficha</button>
          ${
            esEstanteria
              ? `
                <label class="shelf-state-label">
                  <span>Estado</span>
                  <select class="shelf-state" onchange="cambiarEstadoEstanteria(${libro.id}, this.value)">
                    <option value="por_leer" ${estadosEstanteria[String(libro.id)] === "por_leer" ? "selected" : ""}>Por leer</option>
                    <option value="leyendo" ${estadosEstanteria[String(libro.id)] === "leyendo" ? "selected" : ""}>Leyendo</option>
                    <option value="leidos" ${estadosEstanteria[String(libro.id)] === "leidos" ? "selected" : ""}>Leídos</option>
                    <option value="favoritos" ${estadosEstanteria[String(libro.id)] === "favoritos" ? "selected" : ""}>Favoritos</option>
                  </select>
                </label>
                <button class="btn-secondary" onclick="eliminarEstanteria(${libro.id})">Quitar</button>`
              : `<button class="btn-primary" onclick="guardarEstanteria(${libro.id})">+ Lista</button>`
          }
        </div>
      </div>
    </article>
  `;
}

function renderizarCatalogo(lista) {
  contadorLibros.textContent = `${lista.length} obras mostradas`;
  if (lista.length === 0) {
    gridCatalogo.innerHTML = `<p>No se encontraron obras con esos filtros.</p>`;
    return;
  }
  gridCatalogo.innerHTML = lista.map(l => crearTarjetaHTML(l)).join("");
}

function obtenerTropes(libro) {
  if (Array.isArray(libro.tropes)) {
    return libro.tropes.map(trope => String(trope).trim()).filter(Boolean);
  }
  return typeof libro.tropes === "string"
    ? libro.tropes.split(",").map(trope => trope.trim()).filter(Boolean)
    : [];
}

function normalizarTextoBusqueda(valor) {
  return String(valor ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase("es")
    .trim();
}

function actualizarFiltroTropes() {
  const seleccionActual = filtroTrope.value;
  const tropesPorClave = new Map();

  for (const trope of librosDB.flatMap(obtenerTropes)) {
    const clave = normalizarTextoBusqueda(trope);
    if (!tropesPorClave.has(clave)) {
      const etiqueta = trope.charAt(0).toLocaleUpperCase("es") + trope.slice(1);
      tropesPorClave.set(clave, etiqueta);
    }
  }

  const tropes = [...tropesPorClave.entries()]
    .sort(([, a], [, b]) => a.localeCompare(b, "es", { sensitivity: "base" }));
  filtroTrope.replaceChildren(
    new Option("Todos los tropes", "Todos"),
    ...tropes.map(([clave, etiqueta]) => new Option(etiqueta, clave))
  );
  if (seleccionActual !== "Todos") {
    const claveSeleccionada = normalizarTextoBusqueda(seleccionActual);
    filtroTrope.value = tropesPorClave.has(claveSeleccionada) ? claveSeleccionada : "Todos";
  }
}

function actualizarFiltroGeneros() {
  const generoSeleccionado = filtroGenero.value;
  const generosFavoritosSeleccionados = new Set(
    [...registerFavoriteGenres.querySelectorAll('input[name="generosFavoritos"]:checked')]
      .map(checkbox => checkbox.value)
  );
  const generos = [...new Set(librosDB
    .map(libro => String(libro.genero || "").trim())
    .filter(Boolean))]
    .sort((a, b) => a.localeCompare(b, "es"));

  filtroGenero.replaceChildren(
    new Option("Todos los géneros", "Todos"),
    ...generos.map(genero => new Option(genero, genero))
  );
  filtroGenero.value = generos.includes(generoSeleccionado) ? generoSeleccionado : "Todos";

  registerFavoriteGenres.replaceChildren(...generos.map((genero, index) => {
    const etiqueta = document.createElement("label");
    etiqueta.className = "genre-choice";
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.name = "generosFavoritos";
    checkbox.value = genero;
    checkbox.id = `registerFavoriteGenre${index}`;
    checkbox.checked = generosFavoritosSeleccionados.has(genero);
    const texto = document.createElement("span");
    texto.textContent = genero;
    etiqueta.append(checkbox, texto);
    return etiqueta;
  }));
}

function obtenerGenerosFavoritos(usuario) {
  let generosUsuario = usuario?.generosFavoritos ?? usuario?.generos_favoritos;
  if (typeof generosUsuario === "string") {
    try {
      generosUsuario = JSON.parse(generosUsuario);
    } catch {
      generosUsuario = [];
    }
  }
  if (!Array.isArray(generosUsuario)) {
    const generoUnico = usuario?.generoFavorito || usuario?.genero_favorito;
    generosUsuario = generoUnico ? [generoUnico] : [];
  }
  return [...new Set(generosUsuario
    .filter(genero => typeof genero === "string")
    .map(genero => genero.trim())
    .filter(Boolean))];
}

function actualizarAvisoGeneros() {
  const boton = document.getElementById("showAllGenresButton");
  const opcionTodos = [...filtroGenero.options].find(opcion => opcion.value === "Todos");
  if (opcionTodos) {
    opcionTodos.textContent = cuentaAutenticada && generosPreferidosActivos.length && !mostrarCatalogoCompleto
      ? "Mis géneros favoritos"
      : "Todos los géneros";
  }

  if (!cuentaAutenticada || !generosPreferidosActivos.length) {
    preferredGenresNote.hidden = true;
    return;
  }

  preferredGenresNote.hidden = false;
  const generos = generosPreferidosActivos.join(", ");
  if (filtroGenero.value !== "Todos") {
    preferredGenresText.textContent = `Filtrando por ${filtroGenero.value}. Tus géneros favoritos son: ${generos}.`;
    boton.textContent = "Volver a mis géneros";
  } else if (mostrarCatalogoCompleto) {
    preferredGenresText.textContent = `Mostrando todo el catálogo. Elegiste: ${generos}.`;
    boton.textContent = "Mostrar solo mis géneros";
  } else {
    preferredGenresText.textContent = `Mostrando solo tus géneros favoritos: ${generos}.`;
    boton.textContent = "Ver catálogo completo";
  }
}

function mostrarGenerosFavoritosCuenta(generos) {
  const lista = document.getElementById("accountFavoriteGenresList");
  if (!lista) return;
  if (!generos.length) {
    const vacio = document.createElement("p");
    vacio.className = "account-preferences-empty";
    vacio.textContent = "Todavía no has elegido géneros. Selecciónalos para personalizar tu catálogo.";
    lista.replaceChildren(vacio);
    return;
  }
  lista.replaceChildren(...generos.map(genero => {
    const etiqueta = document.createElement("span");
    etiqueta.className = "account-preferred-genre";
    etiqueta.textContent = genero;
    return etiqueta;
  }));
}

function renderizarEditorGenerosCuenta(generosSeleccionados = generosPreferidosActivos) {
  if (!accountFavoriteGenresChoices) return;
  const seleccionados = new Set(generosSeleccionados);
  const generos = [...new Set(librosDB
    .map(libro => String(libro.genero || "").trim())
    .filter(Boolean))]
    .sort((a, b) => a.localeCompare(b, "es"));
  accountFavoriteGenresChoices.replaceChildren(...generos.map((genero, index) => {
    const etiqueta = document.createElement("label");
    etiqueta.className = "genre-choice";
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.name = "accountGenerosFavoritos";
    checkbox.value = genero;
    checkbox.id = `accountFavoriteGenre${index}`;
    checkbox.checked = seleccionados.has(genero);
    const texto = document.createElement("span");
    texto.textContent = genero;
    etiqueta.append(checkbox, texto);
    return etiqueta;
  }));
}

editAccountGenresButton.addEventListener("click", () => {
  renderizarEditorGenerosCuenta();
  accountFavoriteGenresStatus.textContent = "";
  accountFavoriteGenresForm.hidden = false;
  editAccountGenresButton.hidden = true;
  accountFavoriteGenresChoices.querySelector("input")?.focus();
});

document.getElementById("cancelAccountGenresButton").addEventListener("click", () => {
  accountFavoriteGenresForm.reset();
  accountFavoriteGenresForm.hidden = true;
  editAccountGenresButton.hidden = false;
  accountFavoriteGenresStatus.textContent = "";
});

accountFavoriteGenresForm.addEventListener("submit", async evento => {
  evento.preventDefault();
  const generosFavoritos = [...accountFavoriteGenresChoices.querySelectorAll('input[name="accountGenerosFavoritos"]:checked')]
    .map(checkbox => checkbox.value);
  if (!generosFavoritos.length || generosFavoritos.length > 10) {
    accountFavoriteGenresStatus.textContent = "Elige entre uno y diez géneros.";
    return;
  }

  const boton = accountFavoriteGenresForm.querySelector('button[type="submit"]');
  boton.disabled = true;
  accountFavoriteGenresStatus.textContent = "Guardando tus géneros…";
  try {
    const respuesta = await fetch("/api/auth/preferences", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ generosFavoritos })
    });
    const datos = await leerRespuestaCuenta(respuesta);
    if (!respuesta.ok) throw new Error(datos.error || "No se pudieron guardar tus géneros.");

    cuentaAutenticada = datos.usuario;
    generosPreferidosActivos = obtenerGenerosFavoritos(datos.usuario);
    mostrarCatalogoCompleto = false;
    filtroGenero.value = "Todos";
    mostrarGenerosFavoritosCuenta(generosPreferidosActivos);
    actualizarAvisoGeneros();
    aplicarFiltros();
    accountFavoriteGenresForm.hidden = true;
    editAccountGenresButton.hidden = false;
    accountFavoriteGenresStatus.textContent = "Preferencias guardadas.";
    mostrarNotificacion("Géneros favoritos guardados. El catálogo se actualizó.");
  } catch (error) {
    accountFavoriteGenresStatus.textContent = error instanceof TypeError
      ? "No pudimos conectar con el servidor. Inténtalo de nuevo."
      : error.message;
  } finally {
    boton.disabled = false;
  }
});

// Filtros combinados (con validación segura para tropes)
function aplicarFiltros() {
  const texto = normalizarTextoBusqueda(buscador.value);
  const genero = filtroGenero.value;
  const trope = filtroTrope.value;
  const intensidad = filtroIntensidad.value;

  const filtrados = librosDB.filter(libro => {
    const tropes = obtenerTropes(libro);
    const coincideTropes = tropes.some(item => normalizarTextoBusqueda(item).includes(texto));
    const coincideTexto =
      normalizarTextoBusqueda(libro.titulo).includes(texto) ||
      normalizarTextoBusqueda(libro.autor).includes(texto) ||
      coincideTropes;

    const coincideGenero = genero === "Todos"
      ? (mostrarCatalogoCompleto || !generosPreferidosActivos.length || generosPreferidosActivos.includes(libro.genero))
      : libro.genero === genero;
    const coincideTrope = trope === "Todos" ||
      tropes.some(item => normalizarTextoBusqueda(item) === trope);
    const coincideIntensidad = intensidad === "Todos" || libro.intensidad === Number(intensidad);
    
    return coincideTexto && coincideGenero && coincideTrope && coincideIntensidad;
  });

  renderizarCatalogo(filtrados);
}

buscador.addEventListener("input", aplicarFiltros);
filtroGenero.addEventListener("change", () => {
  actualizarAvisoGeneros();
  aplicarFiltros();
});
filtroTrope.addEventListener("change", aplicarFiltros);
filtroIntensidad.addEventListener("change", aplicarFiltros);
filtroEstanteria?.addEventListener("change", actualizarEstanteria);

// Recomendador Emocional: TensorFlow ordena las obras y Gemini explica la selección.
document.getElementById("formRecomendador").addEventListener("submit", async (e) => {
  e.preventDefault();
  const estadoActual = animoActualSelect.value;
  const estadoDeseado = animoDeseadoSelect.value;
  aplicarTema(temasPorAnimoActual[estadoActual] || null);
  const contenedor = document.getElementById("resultadoRecomendador");
  const formulario = e.currentTarget;
  const boton = formulario.querySelector('button[type="submit"]');
  const textoBoton = boton.textContent;

  boton.disabled = true;
  boton.textContent = "Consultando la brújula...";
  formulario.setAttribute("aria-busy", "true");
  contenedor.replaceChildren();
  catalogoSection.hidden = false;
  showFullCatalogButton.hidden = true;
  estadoRecomendador.hidden = true;

  try {
    const respuesta = await fetch("/api/recomendaciones", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ estadoActual, estadoDeseado })
    });

    let datos;
    try {
      datos = await respuesta.json();
    } catch {
      throw new Error("El servidor devolvió una respuesta inválida.");
    }

    if (!respuesta.ok) {
      throw new Error(datos.error || "No se pudo completar la recomendación.");
    }

    const tarjetas = datos.recomendaciones.map(recomendacion => {
      const libro = librosDB.find(obra => obra.id === recomendacion.id);
      if (!libro) {
        throw new Error("La recomendación incluyó una obra que no está en el catálogo.");
      }
      return crearTarjetaHTML(libro, false, recomendacion.explicacion, "eager");
    });

    contenedor.innerHTML = tarjetas.join("");
    if (tarjetas.length) {
      catalogoSection.hidden = true;
      showFullCatalogButton.hidden = false;
      aplicarTema(temasPorAnimoFinal[estadoDeseado] || null);
    }
    if (datos.fuente === "gemini") {
      estadoRecomendador.textContent = datos.introduccion;
      estadoRecomendador.className = "recommender-status is-gemini";
      estadoRecomendador.hidden = false;
    } else {
      estadoRecomendador.textContent = "";
      estadoRecomendador.hidden = true;
    }
  } catch (error) {
    console.error("Error al generar recomendaciones:", error);
    catalogoSection.hidden = false;
    showFullCatalogButton.hidden = true;
    estadoRecomendador.textContent = error instanceof TypeError
      ? "No pudimos conectar con el servidor. Comprueba que esté iniciado e inténtalo de nuevo."
      : error.message;
    estadoRecomendador.className = "recommender-status is-error";
    estadoRecomendador.hidden = false;
  } finally {
    boton.disabled = false;
    boton.textContent = textoBoton;
    formulario.removeAttribute("aria-busy");
  }
});

function escaparHTML(valor) {
  return String(valor).replace(/[&<>"']/g, caracter => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[caracter]);
}

function cerrarFichaLibro() {
  if (!modalLibro.classList.contains("active")) return;

  modalLibro.classList.remove("active");
  modalLibro.setAttribute("aria-hidden", "true");
  document.body.style.overflow = overflowBodyPrevio;
  fichaLibroActualId = null;

  if (elementoConFocoPrevio instanceof HTMLElement) {
    elementoConFocoPrevio.focus();
  }
  elementoConFocoPrevio = null;
}

async function cargarResenasLibro(libroId) {
  const resumen = document.getElementById("reviewSummary");
  const lista = document.getElementById("reviewList");
  if (!resumen || !lista) return;
  try {
    const respuesta = await fetch(`/api/libros/${libroId}/resenas`);
    const datos = await leerRespuestaJSON(respuesta);
    if (!respuesta.ok) throw new Error(datos.error || "No se pudieron cargar las reseñas.");
    resumen.textContent = datos.cantidad
      ? `Puntuación media: ${datos.promedio}/5 · ${datos.cantidad} reseña${datos.cantidad === 1 ? "" : "s"}`
      : "Aún no hay reseñas para esta obra.";
    lista.innerHTML = datos.resenas.length
      ? datos.resenas.map(resena => `
          <article class="review-item">
            <strong>${"★".repeat(resena.puntuacion)}${"☆".repeat(5 - resena.puntuacion)}</strong>
            <p>${escaparHTML(resena.comentario)}</p>
            <p class="review-impact"><strong>Impacto emocional:</strong> ${escaparHTML(resena.impactoEmocional || "Sin indicar")}</p>
            <small>— ${escaparHTML(resena.nombre)}</small>
          </article>
        `).join("")
      : `<p class="detail-empty">Sé la primera persona en compartir tu impresión.</p>`;

    const formulario = document.getElementById("reviewForm");
    if (formulario) {
      const botonResena = formulario.querySelector('button[type="submit"]');
      const ayudaResena = document.getElementById("reviewFormHint");
      if (datos.propia) {
        document.getElementById("reviewRating").value = String(datos.propia.puntuacion);
        document.getElementById("reviewComment").value = datos.propia.comentario;
        document.getElementById("reviewEmotionalImpact").value = datos.propia.impactoEmocional || "";
        document.getElementById("deleteReviewButton").hidden = false;
        botonResena.textContent = "Actualizar reseña";
        ayudaResena.textContent = "Ya compartiste tu opinión sobre esta obra. Puedes actualizarla o eliminarla.";
      } else {
        document.getElementById("reviewRating").value = "";
        document.getElementById("reviewComment").value = "";
        document.getElementById("reviewEmotionalImpact").value = "";
        document.getElementById("deleteReviewButton").hidden = true;
        botonResena.textContent = "Añadir reseña";
        ayudaResena.textContent = "Comparte tu opinión sobre esta obra.";
      }
      formulario.onsubmit = async evento => {
        evento.preventDefault();
        const puntuacion = Number(document.getElementById("reviewRating").value);
        const comentario = document.getElementById("reviewComment").value;
        const impactoEmocional = document.getElementById("reviewEmotionalImpact").value;
        if (!/\p{L}/u.test(comentario) || (impactoEmocional.trim() && !/\p{L}/u.test(impactoEmocional))) {
          resumen.textContent = "La reseña debe incluir texto con al menos una letra; el impacto emocional, si lo escribes, también.";
          resumen.className = "review-summary is-error";
          return;
        }
        try {
          const respuestaGuardar = await fetch(`/api/libros/${libroId}/resenas`, {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ puntuacion, comentario, impactoEmocional })
          });
          const resultado = await leerRespuestaJSON(respuestaGuardar);
          if (!respuestaGuardar.ok) throw new Error(resultado.error || "No se pudo guardar la reseña.");
          await cargarResenasLibro(libroId);
        } catch (error) {
          resumen.textContent = error.message;
          resumen.className = "review-summary is-error";
        }
      };
      document.getElementById("deleteReviewButton").onclick = async () => {
        try {
          const respuestaEliminar = await fetch(`/api/libros/${libroId}/resenas`, { method: "DELETE" });
          if (!respuestaEliminar.ok) {
            const resultado = await leerRespuestaJSON(respuestaEliminar);
            throw new Error(resultado.error || "No se pudo eliminar la reseña.");
          }
          await cargarResenasLibro(libroId);
        } catch (error) {
          resumen.textContent = error.message;
          resumen.className = "review-summary is-error";
        }
      };
    }
  } catch (error) {
    resumen.textContent = error.message;
    resumen.className = "review-summary is-error";
  }
}

// Modal de Ficha Literaria
window.verDetalle = function(id) {
  const libro = librosDB.find(l => l.id === id);
  if (!libro) {
    console.error(`No se encontró el libro con id ${id}.`);
    return;
  }
  fichaLibroActualId = id;

  const tropesHTML = obtenerTropes(libro)
    .filter(Boolean)
    .map(trope => `<span class="trope-pill">${escaparHTML(trope)}</span>`)
    .join("") || `<span class="detail-empty">Sin información disponible</span>`;
  const etiquetasEmocionalesHTML = valor => {
    const etiquetas = (Array.isArray(valor) ? valor : String(valor || "").split(/[,;|]/))
      .map(etiqueta => String(etiqueta).trim())
      .filter(Boolean);
    return etiquetas.length
      ? etiquetas.map(etiqueta => `<span>${escaparHTML(etiqueta)}</span>`).join("")
      : `<span class="detail-emotion-tag is-empty">Sin especificar</span>`;
  };
  const titulo = escaparHTML(libro.titulo);
  const inicial = escaparHTML(libro.titulo.trim().charAt(0) || "?");
  const animoTagsHTML = etiquetasEmocionalesHTML(libro.animo);
  const efectoTagsHTML = etiquetasEmocionalesHTML(libro.efecto);
  const ritmo = escaparHTML(libro.ritmo || "No especificado");
  const anio = escaparHTML(libro.anio || "No especificado");
  const intensidad = Number(libro.intensidad);
  const intensidadSegura = Number.isFinite(intensidad)
    ? Math.min(5, Math.max(0, Math.round(intensidad)))
    : 0;
  const estrellas = "★".repeat(intensidadSegura) + "☆".repeat(5 - intensidadSegura);
  const consultaLectura = encodeURIComponent(`${libro.titulo} ${libro.autor}`);
  const enlacesLecturaHTML = `
    <section class="detail-section reading-options" aria-labelledby="readingOptionsTitle">
      <h3 id="readingOptionsTitle">Opciones para leer</h3>
      <div class="reading-options-grid">
        <a class="reading-option-card" href="https://openlibrary.org/search?q=${consultaLectura}" target="_blank" rel="noopener noreferrer">
          <span class="reading-option-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 5.5h6a3 3 0 0 1 3 3v11a3 3 0 0 0-3-3h-6z"/><path d="M20.5 5.5h-5a3 3 0 0 0-3 3v11a3 3 0 0 1 3-3h5z"/><path d="M6.5 8.5h3M6.5 11h3m5-2.5h3m-3 2.5h3"/></svg>
          </span>
          <span class="reading-option-copy"><strong>Open Library</strong><small>Busca préstamo o lectura digital</small></span>
          <span class="reading-option-arrow" aria-hidden="true">↗</span>
        </a>
        <a class="reading-option-card" href="https://books.google.com/books?q=${consultaLectura}" target="_blank" rel="noopener noreferrer">
          <span class="reading-option-icon reading-option-icon--preview" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M4 5.5h9a3 3 0 0 1 3 3v8H7a3 3 0 0 0-3 3z"/><path d="M16 9h1a3 3 0 0 1 3 3v7h-9a3 3 0 0 0-3 1"/><path d="M7 9h5m-5 3h5"/></svg>
          </span>
          <span class="reading-option-copy"><strong>Google Books</strong><small>Explora vistas previas y ediciones</small></span>
          <span class="reading-option-arrow" aria-hidden="true">↗</span>
        </a>
      </div>
      <p class="reading-options-note">La disponibilidad depende de la edición y el país.</p>
    </section>
  `;

  detalleLibroContenido.innerHTML = `
    <div class="detail-layout">
      <aside class="detail-bookplate" aria-hidden="true">
        ${crearImagenPortadaHTML(libro, "detail-cover-image")}
        <div class="detail-bookplate-fallback">
          <span>Archivo literario</span>
          <strong>${inicial}</strong>
          <span>Ritmo ${ritmo}</span>
        </div>
      </aside>

      <div class="detail-main">
        <p class="detail-kicker">Ficha de lectura</p>
        <span class="badge-genero">${escaparHTML(libro.genero)}</span>
        <h2 class="detail-title" id="modalTitulo">${titulo}</h2>
        <p class="detail-byline">Por <strong>${escaparHTML(libro.autor)}</strong></p>

        <div class="detail-meta">
          <div class="detail-meta-item">
            <span>Género</span>
            <strong>${escaparHTML(libro.genero)}</strong>
          </div>
          <div class="detail-meta-item">
            <span>Intensidad</span>
            <strong>${escaparHTML(libro.intensidad)} / 5</strong>
            <span class="detail-rating-stars" aria-label="${intensidadSegura} de 5 estrellas">${estrellas}</span>
          </div>
          <div class="detail-meta-item">
            <span>Ritmo</span>
            <strong>${ritmo}</strong>
          </div>
          <div class="detail-meta-item">
            <span>Año</span>
            <strong>${anio}</strong>
          </div>
        </div>

        <section class="detail-section">
          <h3>Sobre la historia</h3>
          <p class="detail-synopsis" id="modalSinopsis">${escaparHTML(libro.sinopsis || "Sin sinopsis disponible.")}</p>
        </section>

        ${enlacesLecturaHTML}

        <section class="detail-section">
          <h3>Temas y tropes</h3>
          <div class="detail-tropes">${tropesHTML}</div>
        </section>

        <div class="detail-mood" aria-label="Perfil emocional">
          <div class="detail-mood-card detail-mood-card--state">
            <div class="detail-mood-heading">
              <span class="detail-mood-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M20.7 15.5A8.6 8.6 0 0 1 8.5 3.3 8.7 8.7 0 1 0 20.7 15.5Z"/><path d="m16 4 .4 1.2 1.2.4-1.2.4-.4 1.2-.4-1.2-1.2-.4 1.2-.4z"/></svg></span>
              <strong>Ánimo</strong>
            </div>
            <div class="detail-mood-tags">${animoTagsHTML}</div>
          </div>
          <div class="detail-mood-card detail-mood-card--effect">
            <div class="detail-mood-heading">
              <span class="detail-mood-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="m12 3 1.7 6.3L20 11l-6.3 1.7L12 19l-1.7-6.3L4 11l6.3-1.7z"/><path d="m19 3 .6 2.1L22 6l-2.4.7L19 9l-.6-2.3L16 6l2.4-.9z"/></svg></span>
              <strong>Efecto</strong>
            </div>
            <div class="detail-mood-tags">${efectoTagsHTML}</div>
          </div>
        </div>

        <div class="warning-box">
          <h3>Advertencias de contenido</h3>
          <p>${escaparHTML(libro.advertencias || "Sin advertencias registradas.")}</p>
          <small>Lista orientativa; puede variar según la edición y no es exhaustiva.</small>
        </div>

        <section class="detail-section review-section">
          <h3>Opiniones de lectores</h3>
          <p id="reviewSummary" class="review-summary">Cargando opiniones...</p>
          <div id="reviewList" class="review-list"></div>
          ${cuentaAutenticada ? `
            <form id="reviewForm" class="review-form">
              <p id="reviewFormHint" class="review-summary" aria-live="polite">Comparte tu opinión sobre esta obra.</p>
              <label for="reviewRating">Tu puntuación</label>
              <select id="reviewRating" required>
                <option value="">Selecciona...</option>
                <option value="1">1 estrella</option>
                <option value="2">2 estrellas</option>
                <option value="3">3 estrellas</option>
                <option value="4">4 estrellas</option>
                <option value="5">5 estrellas</option>
              </select>
              <label for="reviewComment">Tu reseña</label>
              <textarea id="reviewComment" maxlength="600" rows="4" required></textarea>
              <label for="reviewEmotionalImpact">¿Qué impacto emocional te dejó?</label>
              <input id="reviewEmotionalImpact" type="text" maxlength="120"
                placeholder="Por ejemplo: esperanza, tensión o calma" required />
              <div class="review-actions">
                <button class="btn-primary" type="submit">Añadir reseña</button>
                <button id="deleteReviewButton" class="btn-secondary" type="button" hidden>Eliminar reseña</button>
                <button class="btn-primary detail-save" type="button" onclick="guardarEstanteria(${libro.id})">${estanteria.includes(libro.id) ? "✓ En mi estantería" : "Guardar en mi estantería"}</button>
              </div>
            </form>
          ` : `<button class="btn-secondary" type="button" onclick="abrirCuenta()">Inicia sesión para opinar</button>`}
        </section>
        ${cuentaAutenticada ? "" : `<button class="btn-primary detail-save" type="button" onclick="guardarEstanteria(${libro.id})">${estanteria.includes(libro.id) ? "✓ Guardado en este equipo" : "Guardar en mi estantería"}</button>`}
      </div>
    </div>
  `;

  elementoConFocoPrevio = document.activeElement;
  overflowBodyPrevio = document.body.style.overflow;
  modalLibro.classList.add("active");
  modalLibro.setAttribute("aria-hidden", "false");
  document.body.style.overflow = "hidden";
  cerrarModal.focus();
  cargarResenasLibro(id);
};

cerrarModal.addEventListener("click", cerrarFichaLibro);

modalLibro.addEventListener("click", evento => {
  if (evento.target === modalLibro) cerrarFichaLibro();
});

document.addEventListener("keydown", evento => {
  if (!modalLibro.classList.contains("active")) return;

  if (evento.key === "Escape") {
    cerrarFichaLibro();
    return;
  }

  if (evento.key !== "Tab") return;
  const elementosEnfocables = [...modalLibro.querySelectorAll(
    'button:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])'
  )].filter(elemento => elemento.getClientRects().length > 0);
  const primero = elementosEnfocables[0];
  const ultimo = elementosEnfocables[elementosEnfocables.length - 1];

  if (!primero || !ultimo) {
    evento.preventDefault();
    modalLibro.focus();
  } else if (evento.shiftKey && document.activeElement === primero) {
    evento.preventDefault();
    ultimo.focus();
  } else if (!evento.shiftKey && document.activeElement === ultimo) {
    evento.preventDefault();
    primero.focus();
  }
});

// Estantería personal persistente
async function leerRespuestaJSON(respuesta) {
  try {
    return await respuesta.json();
  } catch {
    throw new Error("El servidor devolvió una respuesta inválida.");
  }
}

function mostrarEstadoAdmin(mensaje, tipo = "") {
  adminStatus.textContent = mensaje;
  adminStatus.className = `account-status${tipo ? ` is-${tipo}` : ""}`;
  adminStatus.hidden = !mensaje;
}

function mostrarEstadoUsuariosAdmin(mensaje, tipo = "") {
  adminUsersStatus.textContent = mensaje;
  adminUsersStatus.className = `account-status${tipo ? ` is-${tipo}` : ""}`;
  adminUsersStatus.hidden = !mensaje;
}

function mostrarEstadoResenasAdmin(mensaje, tipo = "") {
  adminReviewsStatus.textContent = mensaje;
  adminReviewsStatus.className = `account-status${tipo ? ` is-${tipo}` : ""}`;
  adminReviewsStatus.hidden = !mensaje;
}

async function cargarCatalogoAdministrativo() {
  if (!cuentaAutenticada) return;
  try {
    const respuesta = await fetch("/api/admin/catalogo");
    const datos = await leerRespuestaJSON(respuesta);
    if (!respuesta.ok) throw new Error(datos.error || "No se pudo cargar el catálogo.");
    adminCatalog.innerHTML = datos.libros.map(libro => `
      <article class="admin-catalog-row">
        <div>
          <strong>${escaparHTML(libro.titulo)}</strong>
          <span>${escaparHTML(libro.autor)} · ${escaparHTML(libro.genero)}</span>
        </div>
        <div class="admin-row-actions">
          <button class="btn-secondary" type="button" onclick="editarLibroAdministrativo(${libro.id})">Editar</button>
          ${cuentaAutenticada.rol === "administrador"
            ? `<button class="btn-secondary" type="button" onclick="eliminarLibroAdministrativo(${libro.id})">Eliminar</button>`
            : ""}
        </div>
      </article>
    `).join("");
  } catch (error) {
    console.error("Error cargando el catálogo administrativo:", error);
    mostrarEstadoAdmin(error.message, "error");
  }
}

async function cargarUsuariosAdministrativos() {
  if (cuentaAutenticada?.rol !== "administrador") return;
  try {
    const respuesta = await fetch("/api/admin/usuarios");
    const datos = await leerRespuestaJSON(respuesta);
    if (!respuesta.ok) throw new Error(datos.error || "No se pudieron cargar las cuentas.");
    if (cuentaAutenticada?.rol !== "administrador") return;
    if (!datos.usuarios.length) {
      adminUsersList.innerHTML = `<p class="empty-msg">Todavía no hay cuentas registradas.</p>`;
      return;
    }

    adminUsersList.innerHTML = datos.usuarios.map(usuario => {
      const esCuentaActual = usuario.id === cuentaAutenticada.id;
      const rol = rolesCuenta[usuario.rol] || { etiqueta: "Sin rol", clase: "desconocido" };
      const opcionesRol = [
        ["lector", "Lector"],
        ["editor", "Editor"],
        ["administrador", "Administrador"]
      ].map(([valor, etiqueta]) => `
        <option value="${valor}" ${usuario.rol === valor ? "selected" : ""}>${etiqueta}</option>
      `).join("");
      const fechaRegistro = usuario.created_at
        ? new Date(`${usuario.created_at.replace(" ", "T")}Z`).toLocaleDateString("es", {
            year: "numeric",
            month: "short",
            day: "numeric"
          })
        : "Fecha no disponible";
      return `
        <article class="admin-user-row">
          <div class="admin-user-details">
            <div class="admin-user-heading">
              <strong>${escaparHTML(usuario.nombre)}</strong>
              <span class="role-badge role-badge--${rol.clase}">${rol.etiqueta}</span>
            </div>
            <span>${escaparHTML(usuario.email)}</span>
            <small>Cuenta ${usuario.id} · Registro: ${escaparHTML(fechaRegistro)}</small>
          </div>
          <div class="admin-account-actions">
            <label class="admin-role-control">
              <span>Rol</span>
              <select data-user-role data-user-id="${usuario.id}" data-current-role="${escaparHTML(usuario.rol)}"
                aria-label="Rol de ${escaparHTML(usuario.nombre)}"
                ${esCuentaActual ? "disabled title='Tu rol de administrador está protegido'" : ""}>
                ${opcionesRol}
              </select>
            </label>
            ${esCuentaActual
              ? `<span class="admin-current-account-note">Cuenta actual protegida</span>`
              : `<button class="btn-secondary admin-delete-user" type="button" data-delete-user
                  data-user-id="${usuario.id}" data-user-email="${escaparHTML(usuario.email)}">
                  Eliminar cuenta
                </button>`}
          </div>
        </article>
      `;
    }).join("");
  } catch (error) {
    console.error("Error cargando las cuentas administrativas:", error);
    mostrarEstadoUsuariosAdmin(error.message, "error");
  }
}

async function cargarResenasAdministrativas() {
  if (cuentaAutenticada?.rol !== "administrador") return;
  try {
    const respuesta = await fetch("/api/admin/resenas");
    const datos = await leerRespuestaJSON(respuesta);
    if (!respuesta.ok) throw new Error(datos.error || "No se pudieron cargar las reseñas.");
    if (cuentaAutenticada?.rol !== "administrador") return;
    if (!datos.resenas.length) {
      adminReviewsList.innerHTML = `<p class="empty-msg">Todavía no hay reseñas para moderar.</p>`;
      return;
    }

    adminReviewsList.innerHTML = datos.resenas.map(resena => `
      <article class="admin-review-row">
        <div class="admin-review-heading">
          <strong>${escaparHTML(resena.libroTitulo || `Libro ${resena.libroId}`)}</strong>
          <span>${"★".repeat(resena.puntuacion)}${"☆".repeat(5 - resena.puntuacion)} · ${escaparHTML(resena.nombre)}</span>
        </div>
        <p>${escaparHTML(resena.comentario)}</p>
        <p class="admin-review-impact"><strong>Impacto emocional:</strong> ${escaparHTML(resena.impactoEmocional || "Sin indicar")}</p>
        <div class="admin-review-actions">
          <span class="review-visibility${resena.visible ? " is-visible" : " is-hidden"}">${resena.visible ? "Visible" : "Oculta"}</span>
          <button class="btn-secondary" type="button" data-review-visibility
            data-book-id="${resena.libroId}" data-user-id="${resena.usuarioId}"
            data-visible="${resena.visible}">
            ${resena.visible ? "Ocultar reseña" : "Mostrar reseña"}
          </button>
        </div>
      </article>
    `).join("");
  } catch (error) {
    console.error("Error cargando reseñas para moderación:", error);
    mostrarEstadoResenasAdmin(error.message, "error");
  }
}

adminUsersList.addEventListener("change", async evento => {
  const selectorRol = evento.target.closest("[data-user-role]");
  if (!selectorRol) return;
  const usuarioId = Number(selectorRol.dataset.userId);
  selectorRol.disabled = true;
  mostrarEstadoUsuariosAdmin("Actualizando el acceso de la cuenta...");
  try {
    const respuesta = await fetch(`/api/admin/usuarios/${usuarioId}/rol`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ rol: selectorRol.value })
    });
    const datos = await leerRespuestaJSON(respuesta);
    if (!respuesta.ok) throw new Error(datos.error || "No se pudo actualizar el rol.");
    await cargarUsuariosAdministrativos();
    mostrarEstadoUsuariosAdmin("El rol se actualizó correctamente.", "success");
  } catch (error) {
    await cargarUsuariosAdministrativos();
    mostrarEstadoUsuariosAdmin(error.message, "error");
  }
});

adminUsersList.addEventListener("click", async evento => {
  const boton = evento.target.closest("[data-delete-user]");
  if (!boton) return;
  const usuarioId = Number(boton.dataset.userId);
  const email = boton.dataset.userEmail;
  const confirmado = window.confirm(
    `¿Eliminar la cuenta ${email}? También se borrarán su estantería, reseñas y sesiones.`
  );
  if (!confirmado) return;

  boton.disabled = true;
  mostrarEstadoUsuariosAdmin("Eliminando la cuenta...");
  try {
    const respuesta = await fetch(`/api/admin/usuarios/${usuarioId}`, { method: "DELETE" });
    const datos = await leerRespuestaJSON(respuesta);
    if (!respuesta.ok) throw new Error(datos.error || "No se pudo eliminar la cuenta.");
    await Promise.all([cargarUsuariosAdministrativos(), cargarResenasAdministrativas()]);
    mostrarEstadoUsuariosAdmin(`La cuenta ${email} y sus datos asociados se eliminaron.`, "success");
  } catch (error) {
    mostrarEstadoUsuariosAdmin(error.message, "error");
  } finally {
    if (boton.isConnected) boton.disabled = false;
  }
});

adminReviewsList.addEventListener("click", async evento => {
  const boton = evento.target.closest("[data-review-visibility]");
  if (!boton) return;
  const { bookId, userId, visible } = boton.dataset;
  boton.disabled = true;
  mostrarEstadoResenasAdmin("Actualizando la visibilidad de la reseña...");
  try {
    const respuesta = await fetch(`/api/admin/resenas/${bookId}/${userId}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ visible: visible !== "true" })
    });
    const datos = await leerRespuestaJSON(respuesta);
    if (!respuesta.ok) throw new Error(datos.error || "No se pudo moderar la reseña.");
    await cargarResenasAdministrativas();
    mostrarEstadoResenasAdmin("La visibilidad de la reseña se actualizó.", "success");
  } catch (error) {
    await cargarResenasAdministrativas();
    mostrarEstadoResenasAdmin(error.message, "error");
  }
});

window.editarLibroAdministrativo = function(id) {
  fetch("/api/admin/catalogo")
    .then(respuesta => leerRespuestaJSON(respuesta))
    .then(datos => {
      const libro = datos.libros?.find(item => item.id === id);
      if (!libro) throw new Error("El libro no existe.");
      document.getElementById("adminBookId").value = libro.id;
      document.getElementById("adminTitle").value = libro.titulo || "";
      document.getElementById("adminAuthor").value = libro.autor || "";
      document.getElementById("adminGenre").value = libro.genero || "";
      document.getElementById("adminIntensity").value = libro.intensidad || 1;
      document.getElementById("adminYear").value = libro.anio || "";
      document.getElementById("adminTropes").value = Array.isArray(libro.tropes)
        ? libro.tropes.join(", ")
        : libro.tropes || "";
      document.getElementById("adminMood").value = libro.animo || "";
      document.getElementById("adminEffect").value = libro.efecto || "";
      document.getElementById("adminRhythm").value = libro.ritmo || "";
      document.getElementById("adminSynopsis").value = libro.sinopsis || "";
      document.getElementById("adminWarnings").value = libro.advertencias || "";
      document.getElementById("adminSaveButton").textContent = "Actualizar libro";
      document.getElementById("adminCancelButton").hidden = false;
      adminBookForm.scrollIntoView({ behavior: "smooth", block: "center" });
    })
    .catch(error => mostrarEstadoAdmin(error.message, "error"));
};

window.eliminarLibroAdministrativo = async function(id) {
  if (!window.confirm("¿Eliminar esta obra del catálogo?")) return;
  try {
    const respuesta = await fetch(`/api/admin/catalogo/${id}`, { method: "DELETE" });
    if (!respuesta.ok) {
      const datos = await leerRespuestaJSON(respuesta);
      throw new Error(datos.error || "No se pudo eliminar el libro.");
    }
    mostrarEstadoAdmin("Libro eliminado.", "success");
    await cargarCatalogoAdministrativo();
    await cargarCatalogo();
  } catch (error) {
    mostrarEstadoAdmin(error.message, "error");
  }
};

adminBookForm.addEventListener("submit", async evento => {
  evento.preventDefault();
  const id = document.getElementById("adminBookId").value;
  const datos = {
    titulo: document.getElementById("adminTitle").value,
    autor: document.getElementById("adminAuthor").value,
    genero: document.getElementById("adminGenre").value,
    intensidad: Number(document.getElementById("adminIntensity").value),
    anio: document.getElementById("adminYear").value,
    tropes: document.getElementById("adminTropes").value
      .split(",").map(trope => trope.trim()).filter(Boolean),
    animo: document.getElementById("adminMood").value,
    efecto: document.getElementById("adminEffect").value,
    ritmo: document.getElementById("adminRhythm").value,
    sinopsis: document.getElementById("adminSynopsis").value,
    advertencias: document.getElementById("adminWarnings").value
  };
  try {
    const respuesta = await fetch(
      id ? `/api/admin/catalogo/${id}` : "/api/admin/catalogo",
      {
        method: id ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(datos)
      }
    );
    const resultado = await leerRespuestaJSON(respuesta);
    if (!respuesta.ok) throw new Error(resultado.error || "No se pudo guardar el libro.");
    mostrarEstadoAdmin(id ? "Libro actualizado." : "Libro agregado.", "success");
    adminBookForm.reset();
    document.getElementById("adminBookId").value = "";
    document.getElementById("adminSaveButton").textContent = "Guardar libro";
    document.getElementById("adminCancelButton").hidden = true;
    await cargarCatalogoAdministrativo();
    await cargarCatalogo();
  } catch (error) {
    mostrarEstadoAdmin(error.message, "error");
  }
});

document.getElementById("adminCancelButton").addEventListener("click", () => {
  adminBookForm.reset();
  document.getElementById("adminBookId").value = "";
  document.getElementById("adminSaveButton").textContent = "Guardar libro";
  document.getElementById("adminCancelButton").hidden = true;
});

async function cargarEstanteria() {
  if (!cuentaAutenticada) {
    estanteria = [];
    estadosEstanteria = {};
    actualizarEstanteria();
    return;
  }

  try {
    const respuesta = await fetch("/api/estanteria");
    const datos = await leerRespuestaJSON(respuesta);
    if (!respuesta.ok) throw new Error(datos.error || "No se pudo cargar tu estantería.");
    estanteria = datos.libros.map(libro => libro.libroId);
    estadosEstanteria = {};
    datos.libros.forEach(libro => {
      estadosEstanteria[String(libro.libroId)] = libro.estado;
    });
    actualizarEstanteria();
  } catch (error) {
    console.error("Error cargando la estantería:", error);
  }
}

window.guardarEstanteria = async function(id) {
  if (cuentaAutenticada) {
    try {
      const yaEstabaGuardado = estanteria.includes(id);
      const respuesta = await fetch(`/api/estanteria/${id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ estado: "por_leer" })
      });
      const datos = await leerRespuestaJSON(respuesta);
      if (!respuesta.ok) throw new Error(datos.error || "No se pudo guardar el libro.");
      await cargarEstanteria();
      actualizarBotonesGuardar(id, true);
      mostrarNotificacion(yaEstabaGuardado
        ? "Este libro ya está en tu estantería."
        : "Libro guardado en Mi Estantería.");
    } catch (error) {
      console.error("Error guardando en la estantería:", error);
      mostrarNotificacion(error.message, "error");
    }
    return;
  }

  mostrarEstadoCuenta("Inicia sesión o crea una cuenta para guardar libros en tu estantería personal.", "error");
  abrirCuenta();
};

function actualizarBotonesGuardar(id, permanente) {
  document.querySelectorAll(`.detail-save[onclick="guardarEstanteria(${id})"]`).forEach(boton => {
    boton.textContent = permanente ? "✓ En mi estantería" : "✓ Guardado en este equipo";
    boton.classList.add("is-saved");
    boton.setAttribute("aria-label", permanente
      ? "Libro guardado en Mi Estantería"
      : "Libro guardado en este equipo");
  });
}

function mostrarNotificacion(mensaje, tipo = "success") {
  if (!appToast) return;
  window.clearTimeout(appToastTimer);
  appToast.textContent = mensaje;
  appToast.className = `app-toast is-${tipo}`;
  appToast.hidden = false;
  appToastTimer = window.setTimeout(() => { appToast.hidden = true; }, 3600);
}

window.cambiarEstadoEstanteria = async function(id, estado) {
  if (!cuentaAutenticada) {
    mostrarEstadoCuenta("Inicia sesión para organizar los libros de tu estantería personal.", "error");
    abrirCuenta();
    return;
  }
  estadosEstanteria[String(id)] = estado;
  try {
    const respuesta = await fetch(`/api/estanteria/${id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ estado })
    });
    const datos = await leerRespuestaJSON(respuesta);
    if (!respuesta.ok) throw new Error(datos.error || "No se pudo actualizar el libro.");
    actualizarEstanteria();
  } catch (error) {
    console.error("Error cambiando el estado:", error);
    await cargarEstanteria();
  }
};

window.eliminarEstanteria = async function(id) {
  if (!cuentaAutenticada) {
    mostrarEstadoCuenta("Inicia sesión para quitar libros de tu estantería personal.", "error");
    abrirCuenta();
    return;
  }
  try {
    const respuesta = await fetch(`/api/estanteria/${id}`, { method: "DELETE" });
    if (!respuesta.ok) {
      const datos = await leerRespuestaJSON(respuesta);
      throw new Error(datos.error || "No se pudo quitar el libro.");
    }
    await cargarEstanteria();
  } catch (error) {
    console.error("Error quitando el libro:", error);
  }
};

function actualizarEstanteria() {
  countEstanteria.textContent = estanteria.length;
  const filtro = filtroEstanteria?.value || "todos";
  const guardados = librosDB.filter(l =>
    estanteria.includes(l.id) &&
    (filtro === "todos" || estadosEstanteria[String(l.id)] === filtro)
  );
  if (guardados.length === 0) {
    gridEstanteria.innerHTML = `<p class="empty-msg">Aún no has guardado libros en tu estantería.</p>`;
  } else {
    gridEstanteria.innerHTML = guardados.map(l => crearTarjetaHTML(l, true)).join("");
  }
}

// Vista previa interactiva mientras conectas GDevelop
window.iniciarDemoJuego = function() {
  const container = document.getElementById("gameContainer");
  container.innerHTML = `
    <div>
      <h3 style="color:var(--accent-gold); margin-bottom:0.5rem;">Adivina el Trope Oculto</h3>
      <p style="margin-bottom:1rem;"><em>"Dos rivales académicos en una universidad gótica se ven obligados a compartir una investigación nocturna..."</em></p>
      <div style="display:flex; gap:0.5rem; justify-content:center; flex-wrap:wrap;">
        <button class="btn-secondary" onclick="alert('¡Correcto! Has desbloqueado la insignia Alquimista Literario.')">Dark Academia & Enemies to Lovers</button>
        <button class="btn-secondary" onclick="alert('Intenta de nuevo, observa el entorno universitario.')">Cozy & Small Town</button>
      </div>
    </div>
  `;
};

function mostrarEstadoCuenta(mensaje, tipo = "") {
  accountStatus.textContent = mensaje;
  accountStatus.className = `account-status${tipo ? ` is-${tipo}` : ""}`;
  accountStatus.hidden = !mensaje;
}

function abrirCuenta() {
  if (!accountDialog.open) accountDialog.showModal();
  accountNavLink.setAttribute("aria-expanded", "true");
}

function refrescarFichaTrasAcceso() {
  if (!fichaLibroActualId || !modalLibro.classList.contains("active")) return;
  const libroId = fichaLibroActualId;
  if (accountDialog.open) accountDialog.close();
  window.verDetalle(libroId);
  // El botón que abrió el acceso se reemplazó al actualizar la ficha.
  elementoConFocoPrevio = accountNavLink;
  document.getElementById("reviewRating")?.focus();
  mostrarNotificacion("Sesión iniciada. Ya puedes dejar tu opinión.");
}

function mostrarCasosDeUsoRol(rol) {
  const casos = casosDeUsoPorRol[rol];
  const introduccion = document.getElementById("accountRoleUseCasesIntro");
  const lista = document.getElementById("accountRoleUseCasesList");
  introduccion.textContent = casos?.introduccion || "Funciones disponibles para tu cuenta.";
  lista.replaceChildren(...(casos?.acciones || []).map((accion, indice) => {
    const tarjeta = document.createElement("article");
    tarjeta.className = "role-use-case-card";

    const numero = document.createElement("span");
    numero.className = "role-use-case-number";
    numero.textContent = String(indice + 1).padStart(2, "0");

    const titulo = document.createElement("h4");
    titulo.textContent = accion.titulo;

    const detalle = document.createElement("p");
    detalle.textContent = accion.detalle;

    const enlace = document.createElement("a");
    enlace.href = accion.enlace;
    enlace.dataset.accountAction = "";
    enlace.textContent = accion.accion;

    tarjeta.append(numero, titulo, detalle, enlace);
    return tarjeta;
  }));
}

function mostrarCuenta(usuario) {
  const cuentaAnteriorId = cuentaAutenticada?.id ?? null;
  const autenticado = Boolean(usuario);
  cuentaAutenticada = usuario;
  if (cuentaAnteriorId !== (usuario?.id ?? null)) {
    generosPreferidosActivos = obtenerGenerosFavoritos(usuario);
    mostrarCatalogoCompleto = !generosPreferidosActivos.length;
    filtroGenero.value = "Todos";
    mostrarGenerosFavoritosCuenta(generosPreferidosActivos);
    if (librosDB.length) aplicarFiltros();
  }
  actualizarAvisoGeneros();
  const mostrandoRestablecimiento = Boolean(tokenRestablecimiento);
  const accountTitle = document.getElementById("accountTitle");
  const accountSubtitle = document.getElementById("accountSubtitle");
  accountTitle.textContent = autenticado && !mostrandoRestablecimiento ? "Mi cuenta" : "Tu rincón de lectura";
  accountSubtitle.hidden = autenticado && !mostrandoRestablecimiento;
  accountForms.hidden = autenticado && !mostrandoRestablecimiento;
  accountSignedIn.hidden = !autenticado || mostrandoRestablecimiento;
  const puedeAdministrar = Boolean(usuario && ["editor", "administrador"].includes(usuario.rol));
  adminNavLink.hidden = !puedeAdministrar;
  adminSection.hidden = !puedeAdministrar;
  const puedeGestionarCuentas = Boolean(usuario && usuario.rol === "administrador");
  adminUsersSection.hidden = !puedeGestionarCuentas;
  adminReviewsSection.hidden = !puedeGestionarCuentas;
  if (puedeAdministrar) cargarCatalogoAdministrativo();
  if (puedeGestionarCuentas) {
    cargarUsuariosAdministrativos();
    cargarResenasAdministrativas();
  } else {
    adminUsersList.replaceChildren();
    mostrarEstadoUsuariosAdmin("");
    adminReviewsList.replaceChildren();
    mostrarEstadoResenasAdmin("");
  }
  accountNavLink.textContent = autenticado ? "Mi cuenta" : "Entrar / Registrarse";
  accountNavLink.setAttribute(
    "aria-label",
    autenticado ? "Ver mi cuenta" : "Iniciar sesión o crear una cuenta"
  );
  if (autenticado) {
    mostrarEstadoCuenta("");
    document.getElementById("accountName").textContent = usuario.nombre;
    document.getElementById("accountEmail").textContent = usuario.email;
    const rol = rolesCuenta[usuario.rol] || { etiqueta: "Sin rol", clase: "desconocido" };
    const accountRoleBadge = document.getElementById("accountRoleBadge");
    accountRoleBadge.textContent = rol.etiqueta;
    accountRoleBadge.className = `role-badge role-badge--${rol.clase}`;
    mostrarCasosDeUsoRol(usuario.rol);
    actualizarEstadoMfa();
  } else {
    mostrarGenerosFavoritosCuenta([]);
    accountFavoriteGenresForm.hidden = true;
    editAccountGenresButton.hidden = false;
    accountFavoriteGenresStatus.textContent = "";
    tokenDesafioMfa = "";
    metodoDesafioMfa = "email";
    window.reiniciarMinijuego?.();
    document.getElementById("mfaSetupForm").hidden = true;
    document.getElementById("mfaSetupForm").reset();
    document.getElementById("mfaSetupPassword").value = "";
    document.getElementById("mfaDisableForm").hidden = true;
    document.getElementById("mfaEmailDisableForm").hidden = true;
    document.getElementById("mfaEmailDisablePassword").value = "";
    document.getElementById("mfaRecoveryCodes").hidden = true;
    document.getElementById("mfaRecoveryCodesList").replaceChildren();
    document.getElementById("mfaSetupGate").hidden = true;
    document.getElementById("enableMfaButton").hidden = true;
  }
}

accountNavLink.addEventListener("click", () => {
  document.getElementById("navLinks").classList.remove("open");
  abrirCuenta();
});

closeAccountDialog.addEventListener("click", () => accountDialog.close());
accountDialog.addEventListener("cancel", evento => {
  evento.preventDefault();
  accountDialog.close();
});
accountDialog.addEventListener("keydown", evento => {
  if (evento.key === "Escape") {
    evento.preventDefault();
    accountDialog.close();
  }
});
accountDialog.addEventListener("close", () => {
  accountNavLink.setAttribute("aria-expanded", "false");
  accountNavLink.focus();
});
accountDialog.addEventListener("click", evento => {
  if (evento.target === accountDialog) accountDialog.close();
});

function navegarAElemento(destino, hash = `#${destino.id}`) {
  if (destino.closest("#catalogo")) {
    catalogoSection.hidden = false;
    showFullCatalogButton.hidden = true;
    aplicarTema(null);
  }

  const desplazar = () => {
    if (window.location.hash !== hash) window.history.pushState(null, "", hash);
    window.requestAnimationFrame(() => {
      const esControl = destino.matches("input, select, textarea, button, a[href]");
      destino.scrollIntoView({ behavior: "smooth", block: esControl ? "center" : "start" });
      if (esControl) destino.focus({ preventScroll: true });
    });
  };

  document.getElementById("navLinks").classList.remove("open");
  if (accountDialog.open) {
    accountDialog.addEventListener("close", desplazar, { once: true });
    accountDialog.close();
  } else {
    desplazar();
  }
}

document.addEventListener("click", evento => {
  const enlace = evento.target instanceof Element
    ? evento.target.closest('a[href^="#"]')
    : null;
  if (!enlace) return;

  const hash = enlace.getAttribute("href");
  if (!hash || hash.includes("?")) return;
  let destinoId;
  try {
    destinoId = decodeURIComponent(hash.slice(1));
  } catch {
    return;
  }
  const destino = destinoId ? document.getElementById(destinoId) : null;
  if (!destino) return;

  evento.preventDefault();
  navegarAElemento(destino, hash);
});

showFullCatalogButton.addEventListener("click", () => {
  mostrarCatalogoCompleto = true;
  buscador.value = "";
  filtroGenero.value = "Todos";
  filtroTrope.value = "Todos";
  filtroIntensidad.value = "Todos";
  actualizarAvisoGeneros();
  aplicarFiltros();
  navegarAElemento(catalogoSection, "#catalogo");
});

document.getElementById("showAllGenresButton").addEventListener("click", () => {
  if (!generosPreferidosActivos.length) return;
  if (filtroGenero.value !== "Todos") {
    filtroGenero.value = "Todos";
    mostrarCatalogoCompleto = false;
  } else {
    mostrarCatalogoCompleto = !mostrarCatalogoCompleto;
  }
  actualizarAvisoGeneros();
  aplicarFiltros();
});

function seleccionarFormularioCuenta(modo) {
  const mostrarRegistro = modo === "registro";
  const mostrarSolicitudRestablecimiento = modo === "recuperar";
  const mostrarFormularioRestablecimiento = modo === "restablecer";
  const mostrarDesafioMfa = modo === "mfa";
  const accountTabs = document.querySelector(".account-tabs");
  accountTabs.hidden = mostrarSolicitudRestablecimiento || mostrarFormularioRestablecimiento || mostrarDesafioMfa;
  loginForm.hidden = mostrarRegistro || mostrarSolicitudRestablecimiento || mostrarFormularioRestablecimiento || mostrarDesafioMfa;
  mfaLoginForm.hidden = !mostrarDesafioMfa;
  registerForm.hidden = !mostrarRegistro;
  resendConfirmationButton.hidden = true;
  forgotPasswordForm.hidden = !mostrarSolicitudRestablecimiento;
  passwordResetForm.hidden = !mostrarFormularioRestablecimiento;
  loginTab.classList.toggle("is-active", !mostrarRegistro);
  registerTab.classList.toggle("is-active", mostrarRegistro);
  loginTab.setAttribute("aria-selected", String(!mostrarRegistro));
  registerTab.setAttribute("aria-selected", String(mostrarRegistro));
  loginTab.tabIndex = mostrarRegistro ? -1 : 0;
  registerTab.tabIndex = mostrarRegistro ? 0 : -1;
  mostrarEstadoCuenta("");
}

async function leerRespuestaCuenta(respuesta) {
  const cuerpo = await respuesta.text();
  try {
    return cuerpo ? JSON.parse(cuerpo) : {};
  } catch {
    const tipoContenido = respuesta.headers.get("content-type") || "";
    if (respuesta.status === 404) {
      throw new Error("El servidor local no reconoce esta función. Reinícialo con npm start desde la carpeta del proyecto.");
    }
    if (tipoContenido.includes("text/html")) {
      throw new Error(`El servidor respondió una página web en vez de datos (HTTP ${respuesta.status}). Reinicia el servidor actualizado con npm start.`);
    }
    throw new Error(`No se pudo leer la respuesta del servidor (HTTP ${respuesta.status}).`);
  }
}

function obtenerIndicadoresContrasena(password) {
  return {
    length: password.length >= 8 && password.length <= 128,
    uppercase: /\p{Lu}/u.test(password),
    lowercase: /\p{Ll}/u.test(password),
    number: /\p{N}/u.test(password),
    symbol: /[\p{P}\p{S}]/u.test(password)
  };
}

function actualizarChecklistContrasena(input, checklist) {
  const indicadores = obtenerIndicadoresContrasena(input.value);
  checklist.querySelectorAll("[data-password-check]").forEach(regla => {
    const cumple = Boolean(indicadores[regla.dataset.passwordCheck]);
    regla.classList.toggle("is-valid", cumple);
    regla.setAttribute("aria-label", `${regla.textContent.trim()}: ${cumple ? "cumplido" : "pendiente"}`);
  });
  if (/^(La contraseña|Añade al menos)/.test(accountStatus.textContent)) {
    mostrarEstadoCuenta("");
  }
}

function validarPoliticaContrasena(password) {
  const indicadores = obtenerIndicadoresContrasena(password);
  if (!indicadores.length) {
    return "La contraseña debe tener entre 8 y 128 caracteres.";
  }
  if (!indicadores.uppercase) return "Añade al menos una letra mayúscula.";
  if (!indicadores.lowercase) return "Añade al menos una letra minúscula.";
  if (!indicadores.number) return "Añade al menos un número.";
  if (!indicadores.symbol) return "Añade al menos un símbolo, por ejemplo ! o #.";
  return "";
}

const registerPasswordInput = document.getElementById("registerPassword");
const registerPasswordChecklist = document.getElementById("registerPasswordChecklist");
const newPasswordInput = document.getElementById("newPassword");
const newPasswordChecklist = document.getElementById("newPasswordChecklist");
registerPasswordInput.addEventListener("input", () => actualizarChecklistContrasena(registerPasswordInput, registerPasswordChecklist));
newPasswordInput.addEventListener("input", () => actualizarChecklistContrasena(newPasswordInput, newPasswordChecklist));
registerForm.addEventListener("reset", () => requestAnimationFrame(() => actualizarChecklistContrasena(registerPasswordInput, registerPasswordChecklist)));
passwordResetForm.addEventListener("reset", () => requestAnimationFrame(() => actualizarChecklistContrasena(newPasswordInput, newPasswordChecklist)));

loginTab.addEventListener("click", () => seleccionarFormularioCuenta("inicio"));
registerTab.addEventListener("click", () => seleccionarFormularioCuenta("registro"));
document.getElementById("forgotPasswordButton").addEventListener("click", () => {
  seleccionarFormularioCuenta("recuperar");
});
document.getElementById("backToLoginFromForgot").addEventListener("click", () => {
  seleccionarFormularioCuenta("inicio");
});
document.querySelector(".account-tabs").addEventListener("keydown", evento => {
  if (evento.key === "ArrowRight" || evento.key === "ArrowLeft") {
    evento.preventDefault();
    const modo = loginTab.getAttribute("aria-selected") === "true" ? "registro" : "inicio";
    seleccionarFormularioCuenta(modo);
    (modo === "registro" ? registerTab : loginTab).focus();
  }
});

async function enviarFormularioCuenta(evento) {
  evento.preventDefault();
  const formulario = evento.currentTarget;
  const esRegistro = formulario === registerForm;
  const formData = new FormData(formulario);
  const generosFavoritos = esRegistro
    ? [...new Set(formData.getAll("generosFavoritos").filter(Boolean))]
    : [];
  if (esRegistro && !generosFavoritos.length) {
    mostrarEstadoCuenta("Selecciona al menos un género favorito.", "error");
    registerFavoriteGenres.querySelector('input[name="generosFavoritos"]')?.focus();
    return;
  }
  const boton = formulario.querySelector('button[type="submit"]');
  const textoOriginal = boton.textContent;
  boton.disabled = true;
  boton.textContent = esRegistro ? "Creando cuenta..." : "Iniciando sesión...";
  if (esRegistro) resendConfirmationButton.hidden = true;
  mostrarEstadoCuenta("");
  const datosFormulario = Object.fromEntries(formData);
  if (esRegistro) {
    const errorContrasena = validarPoliticaContrasena(datosFormulario.password);
    if (errorContrasena) {
      mostrarEstadoCuenta(errorContrasena, "error");
      document.getElementById("registerPassword").focus();
      return;
    }
    datosFormulario.generosFavoritos = generosFavoritos;
  }

  try {
    const respuesta = await fetch(esRegistro ? "/api/auth/register" : "/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(datosFormulario)
    });
    const datos = await leerRespuestaCuenta(respuesta);
    if (!respuesta.ok) {
      resendConfirmationButton.hidden = !datos.reenviarConfirmacion;
      throw new Error(datos.error || "No se pudo completar la solicitud.");
    }

    if (datos.confirmationRequired) {
      resendConfirmationButton.hidden = true;
      formulario.reset();
      seleccionarFormularioCuenta("inicio");
      mostrarEstadoCuenta(datos.mensaje || "Revisa tu correo y confirma la cuenta antes de iniciar sesión.", "success");
      return;
    }

    if (datos.mfaRequired) {
      tokenDesafioMfa = datos.challengeToken;
      metodoDesafioMfa = datos.mfaMethod === "totp" ? "totp" : "email";
      formulario.reset();
      seleccionarFormularioCuenta("mfa");
      document.getElementById("mfaLoginIntro").textContent = metodoDesafioMfa === "email"
        ? (datos.message || "Escribe el código de seis dígitos que enviamos a tu correo. También puedes usar un código de recuperación.")
        : "Escribe el código de seis dígitos de tu app autenticadora. También puedes usar un código de recuperación.";
      document.getElementById("mfaLoginCode").focus();
      mostrarEstadoCuenta(metodoDesafioMfa === "email"
        ? "La contraseña coincide. Revisa el correo asociado a tu cuenta."
        : "La contraseña coincide. Confirma el código de seguridad para continuar.", "success");
      return;
    }

    mostrarCuenta(datos.usuario);
    formulario.reset();
    await cargarEstanteria();
    if (!esRegistro) {
      window.reiniciarMinijuego?.();
      refrescarFichaTrasAcceso();
    }
    if (esRegistro) {
      window.reiniciarMinijuego?.();
      generosPreferidosActivos = generosFavoritos;
      buscador.value = "";
      filtroGenero.value = "Todos";
      filtroTrope.value = "Todos";
      filtroIntensidad.value = "Todos";
      preferredGenresText.textContent = `Mostrando libros de tus géneros favoritos: ${generosFavoritos.join(", ")}.`;
      preferredGenresNote.hidden = false;
      aplicarFiltros();
      navegarAElemento(catalogoSection, "#catalogo");
    }
  } catch (error) {
    console.error("Error en el acceso a la cuenta:", error);
    mostrarEstadoCuenta(
      error instanceof TypeError
        ? "No pudimos conectar con el servidor. Inténtalo de nuevo."
        : error.message,
      "error"
    );
  } finally {
    boton.disabled = false;
    boton.textContent = textoOriginal;
  }
}

loginForm.addEventListener("submit", enviarFormularioCuenta);
registerForm.addEventListener("submit", enviarFormularioCuenta);

resendConfirmationButton.addEventListener("click", async () => {
  const formularioActivo = registerForm.hidden ? loginForm : registerForm;
  const emailInput = formularioActivo.elements.namedItem("email");
  const passwordInput = formularioActivo.elements.namedItem("password");
  if (!formularioActivo.reportValidity()) return;

  const textoOriginal = resendConfirmationButton.textContent;
  resendConfirmationButton.disabled = true;
  resendConfirmationButton.textContent = "Enviando enlace...";
  mostrarEstadoCuenta("");
  try {
    const respuesta = await fetch("/api/auth/resend-confirmation", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: emailInput.value, password: passwordInput.value })
    });
    const datos = await leerRespuestaCuenta(respuesta);
    if (!respuesta.ok) throw new Error(datos.error || "No se pudo reenviar el enlace.");
    mostrarEstadoCuenta(datos.mensaje || "Si la cuenta necesita confirmación, recibirás un nuevo enlace.", "success");
  } catch (error) {
    console.error("Error reenviando confirmación:", error);
    mostrarEstadoCuenta(
      error instanceof TypeError
        ? "No pudimos conectar con el servidor. Inténtalo de nuevo."
        : error.message,
      "error"
    );
  } finally {
    resendConfirmationButton.disabled = false;
    resendConfirmationButton.textContent = textoOriginal;
  }
});

const registerNameInput = document.getElementById("registerName");
registerNameInput.addEventListener("input", () => {
  const filtered = registerNameInput.value.replace(/[^\p{L}\p{M} '\u2019-]/gu, "").slice(0, 80);
  if (filtered !== registerNameInput.value) registerNameInput.value = filtered;
  const trimmed = filtered.trim();
  const valid = !trimmed || /^\p{L}\p{M}*(?:[ '\u2019-]?\p{L}\p{M}*)*$/u.test(trimmed);
  registerNameInput.setCustomValidity(filtered && (!trimmed || !valid)
    ? "Escribe un nombre con letras; puedes usar espacios, apóstrofes o guiones, pero no números."
    : "");
});

mfaLoginForm.addEventListener("submit", async evento => {
  evento.preventDefault();
  if (!tokenDesafioMfa) {
    seleccionarFormularioCuenta("inicio");
    mostrarEstadoCuenta("El intento venció. Inicia sesión de nuevo.", "error");
    return;
  }
  const boton = mfaLoginForm.querySelector('button[type="submit"]');
  const textoOriginal = boton.textContent;
  boton.disabled = true;
  boton.textContent = "Verificando…";
  mostrarEstadoCuenta("");
  try {
    const respuesta = await fetch("/api/auth/mfa/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        challengeToken: tokenDesafioMfa,
        code: document.getElementById("mfaLoginCode").value
      })
    });
    const datos = await leerRespuestaCuenta(respuesta);
    if (!respuesta.ok) throw new Error(datos.error || "No se pudo verificar el código.");
    tokenDesafioMfa = "";
    mfaLoginForm.reset();
    mostrarCuenta(datos.usuario);
    await cargarEstanteria();
    window.reiniciarMinijuego?.();
    refrescarFichaTrasAcceso();
  } catch (error) {
    mostrarEstadoCuenta(
      error instanceof TypeError
        ? "No pudimos conectar con el servidor. Inténtalo de nuevo."
        : error.message,
      "error"
    );
  } finally {
    boton.disabled = false;
    boton.textContent = textoOriginal;
  }
});

document.getElementById("backToLoginFromMfa").addEventListener("click", () => {
  tokenDesafioMfa = "";
  mfaLoginForm.reset();
  seleccionarFormularioCuenta("inicio");
});

async function actualizarEstadoMfa() {
  if (!cuentaAutenticada) return;
  const statusText = document.getElementById("mfaStatusText");
  const enableButton = document.getElementById("enableMfaButton");
  const setupGate = document.getElementById("mfaSetupGate");
  const setupForm = document.getElementById("mfaSetupForm");
  const disableForm = document.getElementById("mfaDisableForm");
  const emailDisableForm = document.getElementById("mfaEmailDisableForm");
  try {
    const respuesta = await fetch("/api/auth/mfa/status");
    const datos = await leerRespuestaCuenta(respuesta);
    if (!respuesta.ok) throw new Error(datos.error || "No se pudo consultar MFA.");
    if (!datos.available) {
      statusText.textContent = "MFA está desactivado.";
      setupGate.hidden = true;
      enableButton.hidden = true;
      setupForm.hidden = true;
      disableForm.hidden = true;
      emailDisableForm.hidden = true;
      return;
    }
    if (datos.enabled) {
      statusText.textContent = datos.method === "email"
        ? `MFA está activo: recibirás códigos de acceso en el correo de tu cuenta.${datos.recoveryCodesRemaining > 0 ? ` Quedan ${datos.recoveryCodesRemaining} códigos de recuperación.` : " Ya no quedan códigos de recuperación."}`
        : (datos.recoveryCodesRemaining > 0
          ? `MFA está activo con app autenticadora. Quedan ${datos.recoveryCodesRemaining} códigos de recuperación.`
          : "MFA está activo con app autenticadora. Ya no quedan códigos de recuperación.");
      enableButton.hidden = true;
      setupGate.hidden = true;
      setupForm.hidden = true;
      disableForm.hidden = datos.method === "email";
      emailDisableForm.hidden = datos.method !== "email";
    } else {
      statusText.textContent = datos.emailAvailable
        ? "MFA está desactivado. Puedes proteger tu cuenta con un código de un solo uso enviado a tu correo."
        : "MFA está desactivado.";
      setupGate.hidden = !datos.emailAvailable;
      enableButton.hidden = !datos.emailAvailable;
      setupForm.hidden = true;
      disableForm.hidden = true;
      emailDisableForm.hidden = true;
    }
  } catch (error) {
    statusText.textContent = error instanceof TypeError
      ? "No pudimos consultar la configuración MFA. Inténtalo de nuevo."
      : error.message;
    enableButton.hidden = true;
    setupGate.hidden = true;
    setupForm.hidden = true;
    disableForm.hidden = true;
    emailDisableForm.hidden = true;
  }
}

document.getElementById("enableMfaButton").addEventListener("click", async evento => {
  const boton = evento.currentTarget;
  const password = document.getElementById("mfaSetupPassword").value;
  if (!password) {
    mostrarEstadoCuenta("Escribe tu contraseña actual para continuar.", "error");
    document.getElementById("mfaSetupPassword").focus();
    return;
  }
  boton.disabled = true;
  try {
    const respuesta = await fetch("/api/auth/mfa/email/setup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password })
    });
    const datos = await leerRespuestaCuenta(respuesta);
    if (!respuesta.ok) throw new Error(datos.error || "No se pudo iniciar la configuración.");
    document.getElementById("mfaSetupCode").value = "";
    document.getElementById("mfaSetupForm").hidden = false;
    document.getElementById("mfaRecoveryCodes").hidden = true;
    document.getElementById("mfaSetupGate").hidden = true;
    document.getElementById("mfaSetupPassword").value = "";
    boton.hidden = true;
    document.getElementById("mfaSetupCode").focus();
    mostrarEstadoCuenta("Te enviamos el código de configuración al correo de tu cuenta.", "success");
  } catch (error) {
    mostrarEstadoCuenta(error instanceof TypeError
      ? "No pudimos conectar con el servidor. Inténtalo de nuevo."
      : error.message, "error");
  } finally {
    boton.disabled = false;
  }
});

document.getElementById("cancelMfaSetupButton").addEventListener("click", () => {
  document.getElementById("mfaSetupForm").reset();
  document.getElementById("mfaSetupForm").hidden = true;
  document.getElementById("mfaSetupPassword").value = "";
  actualizarEstadoMfa();
});

document.getElementById("mfaSetupForm").addEventListener("submit", async evento => {
  evento.preventDefault();
  const boton = evento.currentTarget.querySelector('button[type="submit"]');
  const textoOriginal = boton.textContent;
  boton.disabled = true;
  boton.textContent = "Activando…";
  mostrarEstadoCuenta("");
  try {
    const respuesta = await fetch("/api/auth/mfa/email/enable", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: document.getElementById("mfaSetupCode").value })
    });
    const datos = await leerRespuestaCuenta(respuesta);
    if (!respuesta.ok) throw new Error(datos.error || "No se pudo activar MFA.");
    evento.currentTarget.reset();
    evento.currentTarget.hidden = true;
    const lista = document.getElementById("mfaRecoveryCodesList");
    lista.replaceChildren(...datos.recoveryCodes.map(codigo => {
      const item = document.createElement("li");
      const valor = document.createElement("code");
      valor.textContent = codigo;
      item.append(valor);
      return item;
    }));
    document.getElementById("mfaRecoveryCodes").hidden = false;
    cuentaAutenticada.mfaEnabled = true;
    await actualizarEstadoMfa();
    document.getElementById("mfaRecoveryCodes").hidden = false;
    mostrarEstadoCuenta("MFA quedó activo. Guarda ahora los códigos de recuperación; solo se muestran esta vez.", "success");
  } catch (error) {
    mostrarEstadoCuenta(error instanceof TypeError
      ? "No pudimos conectar con el servidor. Inténtalo de nuevo."
      : error.message, "error");
  } finally {
    boton.disabled = false;
    boton.textContent = textoOriginal;
  }
});

document.getElementById("mfaEmailDisableForm").addEventListener("submit", async evento => {
  evento.preventDefault();
  const boton = evento.currentTarget.querySelector('button[type="submit"]');
  const textoOriginal = boton.textContent;
  boton.disabled = true;
  boton.textContent = "Desactivando…";
  mostrarEstadoCuenta("");
  try {
    const respuesta = await fetch("/api/auth/mfa/email/disable", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password: document.getElementById("mfaEmailDisablePassword").value })
    });
    const datos = await leerRespuestaCuenta(respuesta);
    if (!respuesta.ok) throw new Error(datos.error || "No se pudo desactivar MFA.");
    evento.currentTarget.reset();
    mostrarCuenta(null);
    seleccionarFormularioCuenta("inicio");
    await cargarEstanteria();
    mostrarEstadoCuenta("MFA se desactivó y cerramos todas las sesiones. Inicia sesión de nuevo.", "success");
  } catch (error) {
    mostrarEstadoCuenta(error instanceof TypeError
      ? "No pudimos conectar con el servidor. Inténtalo de nuevo."
      : error.message, "error");
  } finally {
    boton.disabled = false;
    boton.textContent = textoOriginal;
  }
});

document.getElementById("mfaDisableForm").addEventListener("submit", async evento => {
  evento.preventDefault();
  const boton = evento.currentTarget.querySelector('button[type="submit"]');
  const textoOriginal = boton.textContent;
  boton.disabled = true;
  boton.textContent = "Desactivando…";
  mostrarEstadoCuenta("");
  try {
    const respuesta = await fetch("/api/auth/mfa/disable", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        password: document.getElementById("mfaDisablePassword").value,
        code: document.getElementById("mfaDisableCode").value
      })
    });
    const datos = respuesta.status === 204 ? {} : await leerRespuestaCuenta(respuesta);
    if (!respuesta.ok) throw new Error(datos.error || "No se pudo desactivar MFA.");
    evento.currentTarget.reset();
    mostrarCuenta(null);
    seleccionarFormularioCuenta("inicio");
    await cargarEstanteria();
    mostrarEstadoCuenta("MFA se desactivó y cerramos todas las sesiones. Inicia sesión de nuevo.", "success");
  } catch (error) {
    mostrarEstadoCuenta(error instanceof TypeError
      ? "No pudimos conectar con el servidor. Inténtalo de nuevo."
      : error.message, "error");
  } finally {
    boton.disabled = false;
    boton.textContent = textoOriginal;
  }
});

document.getElementById("copyMfaRecoveryCodes").addEventListener("click", async () => {
  const codes = [...document.querySelectorAll("#mfaRecoveryCodesList code")]
    .map(elemento => elemento.textContent)
    .join("\n");
  try {
    await navigator.clipboard.writeText(codes);
    mostrarEstadoCuenta("Se copiaron los códigos. Guárdalos en un lugar seguro.", "success");
  } catch {
    mostrarEstadoCuenta("No se pudo copiar. Selecciona los códigos y guárdalos manualmente.", "error");
  }
});

forgotPasswordForm.addEventListener("submit", async evento => {
  evento.preventDefault();
  const boton = forgotPasswordForm.querySelector('button[type="submit"]');
  const textoOriginal = boton.textContent;
  boton.disabled = true;
  boton.textContent = "Enviando...";
  mostrarEstadoCuenta("");
  try {
    const respuesta = await fetch("/api/auth/forgot-password", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: document.getElementById("forgotPasswordEmail").value })
    });
    const datos = await leerRespuestaCuenta(respuesta);
    if (!respuesta.ok) throw new Error(datos.error || "No se pudo enviar la solicitud.");
    mostrarEstadoCuenta(datos.mensaje, "success");
    if (datos.enlaceLocal) {
      const enlaceLocal = document.createElement("a");
      enlaceLocal.href = datos.enlaceLocal;
      enlaceLocal.className = "account-recovery-local-link";
      enlaceLocal.textContent = "Abrir enlace de recuperación local";
      accountStatus.append(document.createElement("br"), enlaceLocal);
    }
    forgotPasswordForm.reset();
  } catch (error) {
    console.error("Error solicitando la recuperación de contraseña:", error);
    mostrarEstadoCuenta(
      error instanceof TypeError
        ? "No pudimos conectar con el servidor. Inténtalo de nuevo."
        : error.message,
      "error"
    );
  } finally {
    boton.disabled = false;
    boton.textContent = textoOriginal;
  }
});

passwordResetForm.addEventListener("submit", async evento => {
  evento.preventDefault();
  const nueva = document.getElementById("newPassword").value;
  const confirmacion = document.getElementById("confirmNewPassword").value;
  const errorContrasena = validarPoliticaContrasena(nueva);
  if (errorContrasena) {
    mostrarEstadoCuenta(errorContrasena, "error");
    document.getElementById("newPassword").focus();
    return;
  }
  if (nueva !== confirmacion) {
    mostrarEstadoCuenta("Las contraseñas no coinciden.", "error");
    return;
  }

  const boton = passwordResetForm.querySelector('button[type="submit"]');
  const textoOriginal = boton.textContent;
  boton.disabled = true;
  boton.textContent = "Guardando...";
  mostrarEstadoCuenta("");
  try {
    const respuesta = await fetch("/api/auth/reset-password", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        token: document.getElementById("passwordResetToken").value,
        password: nueva,
        ...(restablecimientoUsaFirebase ? { proveedor: "firebase" } : {}),
        ...(restablecimientoUsaSupabase ? { proveedor: "supabase" } : {})
      })
    });
    const datos = await leerRespuestaCuenta(respuesta);
    if (!respuesta.ok) throw new Error(datos.error || "No se pudo cambiar la contraseña.");

    tokenRestablecimiento = "";
    restablecimientoUsaFirebase = false;
    restablecimientoUsaSupabase = false;
    window.history.replaceState(null, "", window.location.pathname + window.location.search);
    passwordResetForm.reset();
    mostrarCuenta(null);
    seleccionarFormularioCuenta("inicio");
    mostrarEstadoCuenta(datos.mensaje, "success");
    await cargarEstanteria();
  } catch (error) {
    console.error("Error cambiando la contraseña:", error);
    mostrarEstadoCuenta(
      error instanceof TypeError
        ? "No pudimos conectar con el servidor. Inténtalo de nuevo."
        : error.message,
      "error"
    );
  } finally {
    boton.disabled = false;
    boton.textContent = textoOriginal;
  }
});

async function cargarCuenta() {
  try {
    const respuesta = await fetch("/api/auth/me", { cache: "no-store" });
    const datos = await leerRespuestaCuenta(respuesta);
    if (!respuesta.ok) throw new Error(datos.error || "No se pudo consultar la sesión.");
    mostrarCuenta(datos.usuario);
    await cargarEstanteria();
  } catch (error) {
    console.error("Error consultando la cuenta:", error);
    mostrarEstadoCuenta(
      error instanceof TypeError
        ? "No pudimos conectar con el servidor para consultar tu sesión."
        : error.message,
      "error"
    );
  }
}

document.getElementById("logoutButton").addEventListener("click", async () => {
  const boton = document.getElementById("logoutButton");
  boton.disabled = true;
  try {
    const respuesta = await fetch("/api/auth/logout", { method: "POST" });
    if (!respuesta.ok) {
      const datos = await leerRespuestaCuenta(respuesta);
      throw new Error(datos.error || "No se pudo cerrar la sesión.");
    }
    mostrarCuenta(null);
    await cargarEstanteria();
    seleccionarFormularioCuenta("inicio");
    mostrarEstadoCuenta("Has cerrado sesión.", "success");
  } catch (error) {
    console.error("Error cerrando sesión:", error);
    mostrarEstadoCuenta(
      error instanceof TypeError
        ? "No pudimos conectar con el servidor. Inténtalo de nuevo."
        : error.message,
      "error"
    );
  } finally {
    boton.disabled = false;
  }
});

const parametrosRestablecimiento = window.location.hash.startsWith("#restablecer?")
  ? new URLSearchParams(window.location.hash.slice(window.location.hash.indexOf("?") + 1))
  : null;
const parametrosSupabaseAuth = new URLSearchParams(window.location.hash.slice(1));
const tipoSupabaseAuth = parametrosSupabaseAuth.get("type");
const tokenSupabaseAuth = parametrosSupabaseAuth.get("access_token") || "";
const errorSupabaseAuth = parametrosSupabaseAuth.get("error_code") || parametrosSupabaseAuth.get("error");
const parametrosFirebaseAuth = new URLSearchParams(window.location.search);
const modoFirebaseAuth = parametrosFirebaseAuth.get("mode") || "";
const tokenFirebaseAuth = parametrosFirebaseAuth.get("oobCode") || "";
tokenRestablecimiento = parametrosRestablecimiento?.get("token") || "";
if (modoFirebaseAuth === "resetPassword" && tokenFirebaseAuth) {
  tokenRestablecimiento = tokenFirebaseAuth;
  restablecimientoUsaFirebase = true;
  document.getElementById("passwordResetToken").value = tokenRestablecimiento;
  window.history.replaceState(null, "", window.location.pathname + window.location.hash);
  abrirCuenta();
  seleccionarFormularioCuenta("restablecer");
} else if (parametrosFirebaseAuth.get("firebaseVerified") === "1") {
  window.history.replaceState(null, "", window.location.pathname + window.location.hash);
  window.setTimeout(() => window.reiniciarMinijuego?.(), 0);
  abrirCuenta();
  seleccionarFormularioCuenta("inicio");
  mostrarEstadoCuenta("Correo confirmado. Ya puedes iniciar sesión con tu cuenta.", "success");
} else if (parametrosFirebaseAuth.get("firebasePasswordReset") === "1") {
  window.history.replaceState(null, "", window.location.pathname + window.location.hash);
  abrirCuenta();
  seleccionarFormularioCuenta("inicio");
  mostrarEstadoCuenta("La contraseña se actualizó. Inicia sesión con tu nueva contraseña.", "success");
} else if (errorSupabaseAuth) {
  const descripcion = parametrosSupabaseAuth.get("error_description") || "";
  window.history.replaceState(null, "", window.location.pathname + window.location.search);
  abrirCuenta();
  seleccionarFormularioCuenta("inicio");
  mostrarEstadoCuenta(
    descripcion.toLowerCase().includes("expired")
      ? "El enlace venció o ya se utilizó. Solicita uno nuevo e inténtalo otra vez."
      : "No se pudo validar el enlace de Supabase. Solicita uno nuevo o vuelve a intentarlo.",
    "error"
  );
} else if (tipoSupabaseAuth === "recovery" && tokenSupabaseAuth) {
  tokenRestablecimiento = tokenSupabaseAuth;
  restablecimientoUsaSupabase = true;
  document.getElementById("passwordResetToken").value = tokenRestablecimiento;
  window.history.replaceState(null, "", window.location.pathname + window.location.search);
  abrirCuenta();
  seleccionarFormularioCuenta("restablecer");
} else if (tipoSupabaseAuth === "signup" && tokenSupabaseAuth) {
  window.history.replaceState(null, "", window.location.pathname + window.location.search);
  window.setTimeout(() => window.reiniciarMinijuego?.(), 0);
  abrirCuenta();
  seleccionarFormularioCuenta("inicio");
  mostrarEstadoCuenta("Correo confirmado. Ya puedes iniciar sesión con tu cuenta.", "success");
} else if (tokenRestablecimiento) {
  document.getElementById("passwordResetToken").value = tokenRestablecimiento;
  abrirCuenta();
  seleccionarFormularioCuenta("restablecer");
}

cargarCatalogo();
cargarCuenta();

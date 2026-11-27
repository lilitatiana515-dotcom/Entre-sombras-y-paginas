let librosDB = [];
let estanteria = JSON.parse(localStorage.getItem("estanteriaESP")) || [];

// Referencias DOM
const gridCatalogo = document.getElementById("gridCatalogo");
const gridEstanteria = document.getElementById("gridEstanteria");
const countEstanteria = document.getElementById("countEstanteria");
const contadorLibros = document.getElementById("contadorLibros");
const buscador = document.getElementById("buscador");
const filtroGenero = document.getElementById("filtroGenero");
const filtroIntensidad = document.getElementById("filtroIntensidad");
const modalLibro = document.getElementById("modalLibro");
const detalleLibroContenido = document.getElementById("detalleLibroContenido");

// Menú Hamburguesa Móvil
document.getElementById("menuToggle").addEventListener("click", () => {
  document.getElementById("navLinks").classList.toggle("open");
});

// Cargar libros desde libros.json
async function cargarCatalogo() {
  try {
    const respuesta = await fetch("libros.json");
    librosDB = await respuesta.json();
    contadorLibros.textContent = `${librosDB.length} obras disponibles`;
    renderizarCatalogo(librosDB);
    actualizarEstanteria();
  } catch (error) {
    console.error("Error cargando libros.json:", error);
    contadorLibros.textContent = "Error de carga";
    gridCatalogo.innerHTML = `<p>Abre <strong>index.html</strong> usando la extensión <em>Live Server</em> en VS Code para visualizar el catálogo.</p>`;
  }
}

// Renderizar Tarjetas
function crearTarjetaHTML(libro, esEstanteria = false) {
  const estrellas = "★".repeat(libro.intensidad) + "☆".repeat(5 - libro.intensidad);
  return `
    <article class="card-libro">
      <div class="card-cover">
        <span>${libro.titulo}</span>
      </div>
      <div class="card-body">
        <span class="badge-genero">${libro.genero}</span>
        <h3 class="card-title">${libro.titulo}</h3>
        <p class="card-author">${libro.autor} (${libro.anio})</p>
        <p class="intensidad-tag">Intensidad: ${estrellas}</p>
        <div class="card-actions">
          <button class="btn-secondary" onclick="verDetalle(${libro.id})">Ver ficha</button>
          ${
            esEstanteria
              ? `<button class="btn-secondary" onclick="eliminarEstanteria(${libro.id})">Quitar</button>`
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

// Filtros combinados (con validación segura para tropes)
function aplicarFiltros() {
  const texto = buscador.value.toLowerCase();
  const genero = filtroGenero.value;
  const intensidad = filtroIntensidad.value;

  const filtrados = librosDB.filter(libro => {
    let coincideTropes = false;
    if (Array.isArray(libro.tropes)) {
      coincideTropes = libro.tropes.some(t => t.toLowerCase().includes(texto));
    } else if (typeof libro.tropes === "string") {
      coincideTropes = libro.tropes.toLowerCase().includes(texto);
    }

    const coincideTexto =
      libro.titulo.toLowerCase().includes(texto) ||
      libro.autor.toLowerCase().includes(texto) ||
      coincideTropes;

    const coincideGenero = genero === "Todos" || libro.genero === genero;
    const coincideIntensidad = intensidad === "Todos" || libro.intensidad === Number(intensidad);
    
    return coincideTexto && coincideGenero && coincideIntensidad;
  });

  renderizarCatalogo(filtrados);
}

buscador.addEventListener("input", aplicarFiltros);
filtroGenero.addEventListener("change", aplicarFiltros);
filtroIntensidad.addEventListener("change", aplicarFiltros);

// Recomendador Emocional
document.getElementById("formRecomendador").addEventListener("submit", (e) => {
  e.preventDefault();
  const actual = document.getElementById("animoActual").value;
  const deseado = document.getElementById("animoDeseado").value;
  const contenedor = document.getElementById("resultadoRecomendador");

  const sugeridos = librosDB.filter(
    l => l.animoInicial === actual && l.animoResultado === deseado
  );

  const resultadosFinales = sugeridos.length > 0
    ? sugeridos
    : librosDB.filter(l => l.animoInicial === actual || l.animoResultado === deseado);

  contenedor.innerHTML = resultadosFinales.slice(0, 4).map(l => crearTarjetaHTML(l)).join("");
});

// Modal de Ficha Literaria (con renderizado seguro de tropes)
window.verDetalle = function(id) {
  const libro = librosDB.find(l => l.id === id);
  if (!libro) return;

  let tropesHTML = "";
  if (Array.isArray(libro.tropes)) {
    tropesHTML = libro.tropes.map(t => `<span class="trope-pill">${t}</span>`).join("");
  } else if (typeof libro.tropes === "string") {
    tropesHTML = libro.tropes.split(',').map(t => `<span class="trope-pill">${t.trim()}</span>`).join("");
  }

  detalleLibroContenido.innerHTML = `
    <span class="badge-genero">${libro.genero}</span>
    <h2 style="margin-top:0.5rem;">${libro.titulo}</h2>
    <p style="color:var(--text-muted); margin-bottom:1rem;">Por ${libro.autor} • ${libro.anio}</p>
    <p>${libro.sinopsis}</p>
    
    <div style="margin-top:1rem;">
      <strong>Tropes:</strong><br/>
      ${tropesHTML}
    </div>

    <p style="margin-top:1rem;"><strong>Impacto Emocional:</strong> De <em>${libro.animoInicial}</em> a <em>${libro.animoResultado}</em></p>

    <div class="warning-box">
      <strong>⚠️ Advertencias de contenido:</strong> ${libro.advertencias}
    </div>

    <button class="btn-primary" onclick="guardarEstanteria(${libro.id})">Guardar en mi estantería</button>
  `;
  modalLibro.classList.add("active");
};

document.getElementById("cerrarModal").addEventListener("click", () => {
  modalLibro.classList.remove("active");
});

// Estantería Personal (LocalStorage)
window.guardarEstanteria = function(id) {
  if (!estanteria.includes(id)) {
    estanteria.push(id);
    localStorage.setItem("estanteriaESP", JSON.stringify(estanteria));
    actualizarEstanteria();
  }
};

window.eliminarEstanteria = function(id) {
  estanteria = estanteria.filter(item => item !== id);
  localStorage.setItem("estanteriaESP", JSON.stringify(estanteria));
  actualizarEstanteria();
};

function actualizarEstanteria() {
  countEstanteria.textContent = estanteria.length;
  const guardados = librosDB.filter(l => estanteria.includes(l.id));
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

cargarCatalogo();
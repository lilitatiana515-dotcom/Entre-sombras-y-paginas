(function () {
  "use strict";

  const COLORS = {
    bg: "#121212",
    ivory: "#EAE6DF",
    burgundy: "#7A1C24",
    gold: "#C7A86B"
  };

  const state = {
    catalogo: [],
    mode: "oraculo",
    oracle: { atmosfera: "", trope: "", intensidad: "" },
    timer: null,
    timerSeconds: 20,
    tomo: null,
    phaser: null
  };

  function normalizar(texto) {
    return String(texto || "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase();
  }

  function escapeHTML(valor) {
    return String(valor).replace(/[&<>"']/g, caracter => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;"
    })[caracter]);
  }

  function primeroTermino(valor) {
    if (Array.isArray(valor)) return valor[0] || "";
    return String(valor || "").split(",")[0].trim();
  }

  function troposDelLibro(libro) {
    if (Array.isArray(libro.tropes)) return libro.tropes;
    return String(libro.tropes || "")
      .split(",")
      .map(trope => trope.trim())
      .filter(Boolean);
  }

  function obtenerOpciones() {
    const atmosferas = new Set();
    const tropos = new Set();
    state.catalogo.forEach(libro => {
      String(libro.animo || "").split(",").forEach(valor => {
        const opcion = valor.trim();
        if (opcion) atmosferas.add(opcion);
      });
      troposDelLibro(libro).forEach(trope => tropos.add(trope));
    });
    return {
      atmosferas: [...atmosferas].slice(0, 12),
      tropos: [...tropos].slice(0, 16)
    };
  }

  function puntuacionLibro(libro, filtros) {
    let score = 0;
    const atmosfera = normalizar(filtros.atmosfera || filtros.emocion || "");
    const trope = normalizar(filtros.trope || "");
    const intensidad = Number(filtros.intensidad || 0);
    const animo = normalizar(libro.animo);
    const efecto = normalizar(libro.efecto);
    const tropos = normalizar(troposDelLibro(libro).join(" "));

    if (atmosfera && animo.includes(atmosfera)) score += 5;
    if (trope && tropos.includes(normalizar(trope))) score += 6;
    if (intensidad && Number(libro.intensidad) === intensidad) score += 4;
    if (intensidad && Math.abs(Number(libro.intensidad) - intensidad) === 1) score += 1;
    if (filtros.efecto) {
      const efectoDeseado = normalizar(filtros.efecto);
      if (efecto.includes(efectoDeseado)) score += 5;
    }

    if (filtros.emocion && !atmosfera) {
      const emocion = normalizar(filtros.emocion);
      if (animo.includes(emocion) || efecto.includes(emocion)) score += 4;
    }

    return score;
  }

  function recomendar(filtros) {
    if (!state.catalogo.length) return null;
    const candidatos = state.catalogo
      .map(libro => ({ libro, score: puntuacionLibro(libro, filtros) }))
      .sort((a, b) =>
        b.score - a.score ||
        Number(a.libro.intensidad) - Number(b.libro.intensidad) ||
        a.libro.id - b.libro.id
      );
    return candidatos[0].libro;
  }

  function buscarPortada(libro) {
    if (typeof obtenerFuentesPortada === "function") {
      return obtenerFuentesPortada(libro).url;
    }
    return "";
  }

  function mostrarResultado(libro, titulo) {
    const contenedor = document.getElementById("gameContainer");
    if (!contenedor || !libro) return;

    const portada = buscarPortada(libro);
    contenedor.innerHTML = `
      <div class="game-result" role="status">
        <p class="game-result-kicker">${escapeHTML(titulo)}</p>
        <div class="game-result-book">
          ${portada
            ? `<img src="${escapeHTML(portada)}" alt="Portada de ${escapeHTML(libro.titulo)}" loading="eager">`
            : `<div class="game-result-monogram">${escapeHTML(libro.titulo.charAt(0))}</div>`}
          <div>
            <h3>${escapeHTML(libro.titulo)}</h3>
            <p>${escapeHTML(libro.autor)} · ${escapeHTML(libro.genero)}</p>
            <p><strong>Intensidad:</strong> ${escapeHTML(libro.intensidad)} / 5</p>
            <p class="game-result-tropes">${escapeHTML(troposDelLibro(libro).join(" · "))}</p>
          </div>
        </div>
        <div class="game-result-actions">
          <button type="button" class="btn-primary" id="gameOpenBook">Ver ficha</button>
          <button type="button" class="btn-secondary" id="gameSaveBook">Guardar en mi estantería</button>
          <button type="button" class="btn-secondary" id="gameReplay">Jugar de nuevo</button>
        </div>
      </div>
    `;

    document.getElementById("gameOpenBook").addEventListener("click", () => {
      if (typeof window.verDetalle === "function") window.verDetalle(libro.id);
    });
    document.getElementById("gameSaveBook").addEventListener("click", () => {
      if (typeof window.guardarEstanteria === "function") {
        window.guardarEstanteria(libro.id);
      }
    });
    document.getElementById("gameReplay").addEventListener("click", () => cambiarModo(state.mode));
  }

  function crearEscenaOraculo(contenedor) {
    const opciones = obtenerOpciones();
    const atmosferas = opciones.atmosferas.slice(0, 6);
    const tropos = opciones.tropos.slice(0, 6);

    contenedor.innerHTML = `
      <div class="oracle-game">
        <p class="game-instruction">Elige una carta de cada categoría.</p>
        <div class="oracle-groups">
          <section class="oracle-group">
            <h3>Atmósfera o emoción</h3>
            <div class="oracle-cards" data-oracle-group="atmosfera">
              ${atmosferas.map(valor => `
                <button type="button" class="oracle-card" data-value="${escapeHTML(valor)}">
                  <span>${escapeHTML(valor)}</span>
                </button>
              `).join("")}
            </div>
          </section>
          <section class="oracle-group">
            <h3>Dilema o trope</h3>
            <div class="oracle-cards" data-oracle-group="trope">
              ${tropos.map(valor => `
                <button type="button" class="oracle-card" data-value="${escapeHTML(valor)}">
                  <span>${escapeHTML(valor)}</span>
                </button>
              `).join("")}
            </div>
          </section>
          <section class="oracle-group">
            <h3>Intensidad</h3>
            <div class="oracle-cards" data-oracle-group="intensidad">
              ${[1, 2, 3, 4, 5].map(valor => `
                <button type="button" class="oracle-card intensity-card" data-value="${valor}">
                  <span>${"◆".repeat(valor)}</span>
                  <small>${valor}</small>
                </button>
              `).join("")}
            </div>
          </section>
        </div>
        <button type="button" class="btn-primary game-confirm" id="oracleConfirm" disabled>Consultar el Oráculo</button>
      </div>
    `;

    contenedor.querySelectorAll(".oracle-cards").forEach(grupo => {
      grupo.addEventListener("click", evento => {
        const carta = evento.target.closest(".oracle-card");
        if (!carta) return;
        grupo.querySelectorAll(".oracle-card").forEach(item => item.classList.remove("is-selected"));
        carta.classList.add("is-selected");
        state.oracle[grupo.dataset.oracleGroup] = carta.dataset.value;
        const completo = state.oracle.atmosfera && state.oracle.trope && state.oracle.intensidad;
        document.getElementById("oracleConfirm").disabled = !completo;
      });
    });

    document.getElementById("oracleConfirm").addEventListener("click", () => {
      const libro = recomendar({
        atmosfera: state.oracle.atmosfera,
        trope: state.oracle.trope,
        intensidad: Number(state.oracle.intensidad)
      });
      mostrarResultado(libro, "El Oráculo ha elegido");
      if (state.phaser) state.phaser.setAura("gold");
    });
  }

  function crearEscenaAlquimia(contenedor) {
    const opciones = obtenerOpciones();
    const emociones = opciones.atmosferas.slice(0, 8);
    const tropos = opciones.tropos.slice(0, 8);
    const seleccion = { emocion: "", trope: "" };

    contenedor.innerHTML = `
      <div class="alchemy-game">
        <p class="game-instruction">Haz clic o arrastra una emoción y un trope al caldero.</p>
        <div class="alchemy-ingredients">
          <div>
            <h3>Emoción actual</h3>
            <div class="ingredient-list" id="emotionIngredients">
              ${emociones.map(valor => `
                <button type="button" class="alchemy-ingredient" draggable="true" data-kind="emocion" data-value="${escapeHTML(valor)}">${escapeHTML(valor)}</button>
              `).join("")}
            </div>
          </div>
          <button type="button" class="alchemy-cauldron" id="alchemyCauldron" aria-label="Caldero literario">
            <span>Caldero</span>
          </button>
          <div>
            <h3>Trope</h3>
            <div class="ingredient-list" id="tropeIngredients">
              ${tropos.map(valor => `
                <button type="button" class="alchemy-ingredient" draggable="true" data-kind="trope" data-value="${escapeHTML(valor)}">${escapeHTML(valor)}</button>
              `).join("")}
            </div>
          </div>
        </div>
        <p id="alchemySelection" class="alchemy-selection">Aún no hay ingredientes seleccionados.</p>
        <button type="button" class="btn-primary" id="alchemyConfirm" disabled>Mezclar y revelar</button>
      </div>
    `;

    function seleccionar(ingrediente) {
      seleccion[ingrediente.dataset.kind] = ingrediente.dataset.value;
      contenedor.querySelectorAll(`.alchemy-ingredient[data-kind="${ingrediente.dataset.kind}"]`)
        .forEach(item => item.classList.remove("is-selected"));
      ingrediente.classList.add("is-selected");
      document.getElementById("alchemySelection").textContent =
        `${seleccion.emocion || "Emoción"} + ${seleccion.trope || "Trope"}`;
      document.getElementById("alchemyConfirm").disabled = !(seleccion.emocion && seleccion.trope);
      if (state.phaser) state.phaser.addIngredient();
    }

    contenedor.querySelectorAll(".alchemy-ingredient").forEach(ingrediente => {
      ingrediente.addEventListener("click", () => seleccionar(ingrediente));
      ingrediente.addEventListener("dragstart", evento => {
        evento.dataTransfer.setData("text/plain", JSON.stringify({
          kind: ingrediente.dataset.kind,
          value: ingrediente.dataset.value
        }));
      });
    });

    const caldero = document.getElementById("alchemyCauldron");
    caldero.addEventListener("dragover", evento => evento.preventDefault());
    caldero.addEventListener("drop", evento => {
      evento.preventDefault();
      try {
        const ingrediente = JSON.parse(evento.dataTransfer.getData("text/plain"));
        const boton = [...contenedor.querySelectorAll(".alchemy-ingredient")]
          .find(item =>
            item.dataset.kind === ingrediente.kind &&
            item.dataset.value === ingrediente.value
          );
        if (boton) seleccionar(boton);
      } catch (error) {
        console.warn("No se pudo leer el ingrediente:", error);
      }
    });

    document.getElementById("alchemyConfirm").addEventListener("click", () => {
      if (state.phaser) state.phaser.burst();
      const libro = recomendar({
        emocion: seleccion.emocion,
        trope: seleccion.trope,
        efecto: seleccion.emocion.includes("Triste") ? "esperanza" : ""
      });
      window.setTimeout(() => mostrarResultado(libro, "La alquimia literaria encontró"), 450);
    });
  }

  function mezclarOpciones(libroCorrecto) {
    const otros = state.catalogo.filter(libro => libro.id !== libroCorrecto.id);
    const mezclados = [...otros]
      .sort(() => Math.random() - 0.5)
      .slice(0, 2);
    return [libroCorrecto, ...mezclados].sort(() => Math.random() - 0.5);
  }

  function crearEscenaTomo(contenedor) {
    detenerTimer();
    const elegible = state.catalogo.filter(libro => troposDelLibro(libro).length);
    if (!elegible.length) {
      contenedor.innerHTML = `<p class="game-error">No hay suficientes libros con pistas disponibles.</p>`;
      return;
    }
    state.tomo = elegible[Math.floor(Math.random() * elegible.length)];
    const opciones = mezclarOpciones(state.tomo);
    state.timerSeconds = 20;

    contenedor.innerHTML = `
      <div class="tomo-game">
        <div class="tomo-header">
          <p>Identifica el tomo</p>
          <p class="tomo-timer" id="tomoTimer" aria-live="polite">00:${String(state.timerSeconds).padStart(2, "0")}</p>
        </div>
        <div class="tomo-clues">
          <p><span>Atmósfera</span><strong>${escapeHTML(primeroTermino(state.tomo.animo) || "No especificada")}</strong></p>
          <p><span>Tropos</span><strong>${escapeHTML(troposDelLibro(state.tomo).slice(0, 3).join(" · ") || "No especificados")}</strong></p>
          <p><span>Intensidad</span><strong>${"◆".repeat(Number(state.tomo.intensidad) || 1)}</strong></p>
        </div>
        <div class="tomo-options">
          ${opciones.map(libro => `
            <button type="button" class="tomo-option" data-id="${libro.id}">
              ${escapeHTML(libro.titulo)}
            </button>
          `).join("")}
        </div>
      </div>
    `;

    contenedor.querySelectorAll(".tomo-option").forEach(boton => {
      boton.addEventListener("click", () => {
        detenerTimer();
        const acierto = Number(boton.dataset.id) === state.tomo.id;
        boton.classList.add(acierto ? "is-correct" : "is-wrong");
        if (acierto) {
          mostrarResultado(state.tomo, "¡Encontraste el tomo!");
        } else {
          const contenedorActual = document.getElementById("gameContainer");
          contenedorActual.innerHTML = `
            <div class="game-result">
              <p class="game-result-kicker">No era ese tomo</p>
              <h3>La respuesta era ${escapeHTML(state.tomo.titulo)}</h3>
              <p>${escapeHTML(state.tomo.autor)} · ${escapeHTML(state.tomo.genero)}</p>
              <div class="game-result-actions">
                <button type="button" class="btn-primary" id="gameOpenBook">Ver ficha</button>
                <button type="button" class="btn-secondary" id="gameSaveBook">Guardar en mi estantería</button>
                <button type="button" class="btn-secondary" id="gameReplay">Intentar otro tomo</button>
              </div>
            </div>
          `;
          document.getElementById("gameOpenBook").addEventListener("click", () => window.verDetalle(state.tomo.id));
          document.getElementById("gameSaveBook").addEventListener("click", () => window.guardarEstanteria(state.tomo.id));
          document.getElementById("gameReplay").addEventListener("click", () => cambiarModo("tomo"));
        }
      });
    });

    state.timer = window.setInterval(() => {
      state.timerSeconds -= 1;
      const timer = document.getElementById("tomoTimer");
      if (timer) timer.textContent = `00:${String(Math.max(0, state.timerSeconds)).padStart(2, "0")}`;
      if (state.timerSeconds <= 0) {
        detenerTimer();
        mostrarResultado(state.tomo, "El tiempo selló el tomo");
      }
    }, 1000);
  }

  function detenerTimer() {
    if (state.timer) {
      window.clearInterval(state.timer);
      state.timer = null;
    }
  }

  function cambiarModo(modo) {
    state.mode = modo;
    detenerTimer();
    document.querySelectorAll(".game-mode-tab").forEach(tab => {
      const activo = tab.dataset.mode === modo;
      tab.classList.toggle("is-active", activo);
      tab.setAttribute("aria-selected", String(activo));
    });
    const contenedor = document.getElementById("gameContainer");
    if (!contenedor) return;

    if (modo === "oraculo") crearEscenaOraculo(contenedor);
    if (modo === "alquimia") crearEscenaAlquimia(contenedor);
    if (modo === "tomo") crearEscenaTomo(contenedor);
  }

  function reiniciarMinijuego() {
    detenerTimer();
    state.oracle = { atmosfera: "", trope: "", intensidad: "" };
    state.timerSeconds = 20;
    state.tomo = null;
    state.phaser?.setAura?.("burgundy");
    if (state.catalogo.length) cambiarModo("oraculo");
  }

  window.reiniciarMinijuego = reiniciarMinijuego;

  class GuardianScene extends Phaser.Scene {
    constructor() {
      super("GuardianScene");
      this.emitter = null;
      this.aura = null;
    }

    create() {
      const width = this.scale.width;
      const height = this.scale.height;
      const graphics = this.make.graphics({ x: 0, y: 0, add: false });
      graphics.fillStyle(0xc7a86b, 1);
      graphics.fillCircle(4, 4, 4);
      graphics.generateTexture("goldParticle", 8, 8);
      graphics.clear();
      graphics.fillStyle(0x7a1c24, 1);
      graphics.fillCircle(4, 4, 4);
      graphics.generateTexture("burgundyParticle", 8, 8);
      graphics.destroy();

      this.cameras.main.setBackgroundColor(COLORS.bg);
      this.aura = this.add.circle(width / 2, height / 2, Math.min(width, height) * 0.28, 0x7a1c24, 0.08);
      this.add.circle(width / 2, height / 2, Math.min(width, height) * 0.2, 0xc7a86b, 0.025).setStrokeStyle(1, 0xc7a86b, 0.18);
      this.emitter = this.add.particles(width / 2, height / 2, "goldParticle", {
        speed: { min: 8, max: 34 },
        angle: { min: 0, max: 360 },
        scale: { start: 0.28, end: 0 },
        lifespan: 1800,
        frequency: 160,
        quantity: 1,
        alpha: { start: 0.75, end: 0 },
        blendMode: "ADD"
      });
      this.emitter.setDepth(0);

      this.scale.on("resize", gameSize => {
        const nextWidth = gameSize.width;
        const nextHeight = gameSize.height;
        this.aura.setPosition(nextWidth / 2, nextHeight / 2);
      });
    }

    setAura(tipo) {
      if (!this.aura) return;
      this.aura.setFillStyle(tipo === "gold" ? 0xc7a86b : 0x7a1c24, 0.12);
    }

    addIngredient() {
      if (!this.emitter) return;
      this.emitter.emitParticleAt(this.scale.width / 2, this.scale.height / 2, 12);
    }

    burst() {
      if (!this.emitter) return;
      this.emitter.emitParticleAt(this.scale.width / 2, this.scale.height / 2, 70);
      this.setAura("gold");
    }
  }

  function inicializarPhaser() {
    if (!window.Phaser) {
      console.error("Phaser 3 no está disponible.");
      return;
    }
    state.phaser = new Phaser.Game({
      type: Phaser.AUTO,
      parent: "phaserGame",
      transparent: false,
      width: 850,
      height: 478,
      scale: {
        mode: Phaser.Scale.FIT,
        autoCenter: Phaser.Scale.CENTER_BOTH
      },
      scene: GuardianScene,
      render: {
        pixelArt: false,
        antialias: true
      }
    });

    window.setTimeout(() => {
      const scene = state.phaser.scene.getScene("GuardianScene");
      state.phaser.setAura = tipo => scene.setAura(tipo);
      state.phaser.addIngredient = () => scene.addIngredient();
      state.phaser.burst = () => scene.burst();
    }, 300);
  }

  async function inicializar() {
    const contenedor = document.getElementById("gameContainer");
    if (!contenedor) return;

    try {
      const respuesta = await fetch("/api/libros");
      if (!respuesta.ok) throw new Error("No se pudo cargar el catálogo.");
      state.catalogo = await respuesta.json();
      inicializarPhaser();
      document.querySelectorAll(".game-mode-tab").forEach(tab => {
        tab.addEventListener("click", () => cambiarModo(tab.dataset.mode));
      });
      cambiarModo("oraculo");
    } catch (error) {
      contenedor.innerHTML = `<p class="game-error">${escapeHTML(error.message)}</p>`;
      console.error("Error iniciando el minijuego:", error);
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", inicializar);
  } else {
    inicializar();
  }
})();

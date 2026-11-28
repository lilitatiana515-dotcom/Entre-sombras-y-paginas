const tf = require("@tensorflow/tfjs");

const estados = {
  triste: ["triste", "decaido", "melancolico", "roto"],
  ansioso: ["ansioso", "inquieto", "estresado", "abrumado"],
  nostalgico: ["nostalgico", "melancolico", "pensativo", "contemplativo"],
  aburrido: ["aburrido", "apatico", "rutinario", "sin energia", "distraido"]
};

const destinos = {
  reconfortado: ["reconfort", "calidez", "bienestar", "ligereza", "ternura", "sanacion", "calma", "confort", "risas", "humor", "alegria"],
  esperanzado: ["esperanza", "optimismo", "sanacion", "redencion", "empoderamiento", "fortaleza", "inspiracion"],
  intrigado: ["intriga", "suspenso", "misterio", "ingenio", "curiosidad", "puzzle", "giro", "investigacion"],
  empoderado: ["empoderamiento", "adrenalina", "accion", "epica", "peligro", "venganza", "intensidad", "aventura", "catarsis"]
};

function normalizar(texto) {
  return String(texto || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

function obtenerPerfil(perfiles, valor) {
  const clave = normalizar(valor);
  return perfiles[clave] || null;
}

function isValidRecommendationInput(estadoActual, estadoDeseado) {
  return Boolean(obtenerPerfil(estados, estadoActual) && obtenerPerfil(destinos, estadoDeseado));
}

function similitudesCoseno(libros, terminos, campo) {
  const matriz = libros.map(libro => {
    const texto = normalizar(libro[campo]);
    return terminos.map(termino => Number(texto.includes(termino)));
  });

  return tf.tidy(() => {
    const vectoresLibros = tf.tensor2d(matriz, [libros.length, terminos.length]);
    const vectorConsulta = tf.ones([terminos.length]);
    const productoPunto = tf.matMul(vectoresLibros, vectorConsulta.reshape([terminos.length, 1])).reshape([libros.length]);
    const magnitudLibros = tf.sum(tf.square(vectoresLibros), 1).sqrt();
    const magnitudConsulta = Math.sqrt(terminos.length);
    const similitudes = productoPunto.div(magnitudLibros.mul(magnitudConsulta).add(1e-8));
    return Array.from(similitudes.dataSync());
  });
}

async function rankBooksWithTensorflow(libros, estadoActual, estadoDeseado, limite = 4) {
  const terminosEstado = obtenerPerfil(estados, estadoActual);
  const terminosDestino = obtenerPerfil(destinos, estadoDeseado);
  if (!terminosEstado || !terminosDestino) {
    throw new TypeError("El estado emocional seleccionado no es válido.");
  }
  if (!Array.isArray(libros) || libros.length === 0) {
    throw new TypeError("El catálogo no contiene libros para recomendar.");
  }

  await tf.ready();
  const similitudEstado = similitudesCoseno(libros, terminosEstado, "animo");
  const similitudDestino = similitudesCoseno(libros, terminosDestino, "efecto");

  return libros
    .map((libro, indice) => ({
      libro,
      puntuacion: similitudEstado[indice] * 0.45 + similitudDestino[indice] * 0.55
    }))
    .sort((a, b) => b.puntuacion - a.puntuacion || a.libro.id - b.libro.id)
    .slice(0, Math.max(1, limite))
    .map(resultado => resultado.libro);
}

function createLocalExplanation(libro, estadoActual, estadoDeseado) {
  return `Sus etiquetas (${libro.animo}; ${libro.efecto}) pueden acompañar tu recorrido de ${estadoActual} hacia ${estadoDeseado}.`;
}

module.exports = {
  createLocalExplanation,
  isValidRecommendationInput,
  rankBooksWithTensorflow
};

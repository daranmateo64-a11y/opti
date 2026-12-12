# Optimizá

Sistema de optimización de cortes para **vidrio, perfiles de aluminio y melamina**. Lleva el stock del taller y, para
cada pedido, muestra varias formas de cortar con el **desperdicio real** de cada una.

## La idea

Cortar de la plancha o barra que deja menos sobrante no siempre es lo mejor: si ese sobrante es una tira chica, no
sirve y es desperdicio. A veces conviene cortar de otra porque lo que sobra es un **sobrante útil** que vuelve al stock.

- **Sobrante útil**: llega al tamaño mínimo de la configuración (en planchas, los dos lados en cualquier orientación;
  en barras, el largo). Vuelve al stock al confirmar el corte.
- **Desperdicio**: todo lo demás (tiras chicas, grosor del corte, despunte).

## Materiales

| Material | Stock | Corte |
|---|---|---|
| Vidrio | tipo, ancho, alto | por superficie, cortes guillotina; cada pieza se puede girar o no |
| Aluminio | línea/tipo, color, largo (exterior) | por largo; corte 90°/90°, 45°/45° o 45°/90° |
| Melamina | color, espesor, largo, ancho | por superficie; con "Veta" la pieza no se gira (el largo va en el sentido de la veta) |

Al empezar se eligen los materiales que se usan; los demás no aparecen. Se cambia desde el menú.

## Cómo se usa

Abajo hay tres secciones: **Cortar**, **Stock** e **Historial**. Arriba, el material (si se usa más de uno), la ruedita
de configuración y el menú.

1. **Stock**: se elige el lote y se toca *+ Agregar*: tipo, medida, etiqueta (**Hoja/Barra** o **Sobrante**),
   cantidad (o *sin límite*) y nota. Si ya existe la misma medida del mismo tipo, con la misma etiqueta y nota, se suma
   a la cantidad. El stock se ve agrupado por tipo: se toca un tipo y se abren todas sus medidas, con − / + para la
   cantidad y tocando la medida se edita. Hay buscador por tipo, medida o nota.
2. **Cortar**: se elige el lote (si hay uno solo aparece directo), el tipo, y se cargan las medidas (A, B, C…) con
   cantidad, nombre y observación. *Ver opciones de corte* muestra hasta tres opciones:
   - **Menos desperdicio** (★ recomendada).
   - **Sobrantes primero**: gasta primero los sobrantes.
   - **Menos hojas/barras**: pone la mayor cantidad de piezas en cada una.
   Cada opción tiene su dibujo dentro de un recuadro fijo, con la hoja de origen y sus medidas, las piezas (naranja), los sobrantes (verde) y el desperdicio (rojo rayado).
3. **Confirmar este corte** descuenta lo usado, agrega los sobrantes útiles al mismo lote y guarda el corte en el
   **Historial**, desde donde se puede volver a mandar el **PDF**.

## Datos

Todo se guarda en el teléfono (almacenamiento del navegador). Desde el menú se descarga una **copia de seguridad** y se
vuelve a cargar. El stock de la versión anterior (sólo vidrio) se pasa solo a Vidrio, lote "General"; si un mismo tipo
tenía varios espesores, el espesor queda en el nombre del tipo.

## En el teléfono

Página: https://daranmateo64-a11y.github.io/opti/ (GitHub Pages, publicada desde esta rama, carpeta raíz).

Se instala como app: en Android, Chrome → menú ⋮ → *Instalar app*; en iPhone, Safari → Compartir → *Agregar a inicio*.
Instalada funciona sin internet.

## En la computadora

Es una página estática. Servila con cualquier servidor estático:

```sh
python3 -m http.server 8000
# abrir http://localhost:8000
```

## Código

- `src/optimizer.js`: optimizador (planchas con cortes guillotina y barras con mochila acotada) y las tres opciones.
- `src/materials.js`: definición de cada material.
- `src/stock.js`: descontar un corte del stock y resumen.
- `src/store.js`: guardado y migración.
- `src/pdf.js`: generador de PDF propio (funciona sin conexión).
- `src/tour.js`: guía de la primera vez.

```sh
npm test
```

## APK para Android

`android/` tiene una app nativa mínima que abre la página publicada a pantalla completa (por eso se actualiza sola)
y le da a la página compartir el PDF y guardar la copia de seguridad en *Descargas*.

```sh
ANDROID_HOME=~/android-sdk KEYSTORE=optimiza-firma.jks KEYSTORE_PASS=... android/build.sh
```

Necesita `build-tools;35.0.0` y `platforms;android-35`. El archivo de firma (`.jks`) no está en el repositorio:
hay que guardarlo, porque las versiones nuevas del APK tienen que firmarse con el mismo para instalarse encima.

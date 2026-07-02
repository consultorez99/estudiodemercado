"""
build_notebook.py — Genera Prediccion_Vivienda_ML.ipynb con la sección
'## DATOS REALES AGS' (calibración del modelo hedónico con datos reales).

El notebook sintético original no estaba en el repo, así que este notebook se crea
desde cero con la sección de datos reales como contenido principal. Si más adelante
aparece el original, estas celdas se anteponen tal cual bajo ese header.
"""
import nbformat as nbf

nb = nbf.v4.new_notebook()
cells = []
md = lambda s: cells.append(nbf.v4.new_markdown_cell(s))
code = lambda s: cells.append(nbf.v4.new_code_cell(s))

md("""## DATOS REALES AGS

Calibración del modelo hedónico con **datos reales de Aguascalientes** scrapeados
(`listings_modelo.csv`, 88 filas, colonias confiables).

> ℹ️ El notebook sintético original (`Prediccion_Vivienda_ML.ipynb`) no se encontró
> en el repositorio, por lo que estas celdas son contenido nuevo. No se borró ninguna
> sección previa (no había ninguna). Si recuperas el original, estas celdas van al
> inicio, antes de las secciones sintéticas.

**Cambios vs. el modelo sintético:**
- Se **quitan**: `edad`, `pisos`, `dist_centro`, `anio` (no disponibles en el scraping).
- Se **mantienen**: `area_construida`, `banos`, `area_lote` (NULL → 0).
- Se **agregan**: `colonia` y `tipo` como categóricas (one-hot).
- Variable dependiente: `precio` (sin log, para interpretabilidad).
""")

code("""import json
import os
from datetime import date

import numpy as np
import pandas as pd
import matplotlib.pyplot as plt

from sklearn.linear_model import LinearRegression
from sklearn.ensemble import RandomForestRegressor
from sklearn.neural_network import MLPRegressor
from sklearn.preprocessing import StandardScaler
from sklearn.pipeline import make_pipeline
from sklearn.metrics import r2_score, mean_squared_error

FECHA_CALIBRACION = "2026-06-22"
N_GUARD = 150  # umbral de "dataset pequeño"

def money(x):
    return f"${x:,.0f}"

def metricas(y_true, y_pred):
    \"\"\"R2, RMSE y MnAPE (error mediano porcentual, métrica principal).\"\"\"
    y_true = np.asarray(y_true, dtype=float)
    y_pred = np.asarray(y_pred, dtype=float)
    r2 = r2_score(y_true, y_pred)
    rmse = float(np.sqrt(mean_squared_error(y_true, y_pred)))
    mnape = float(np.median(np.abs((y_pred - y_true) / y_true)) * 100.0)
    return r2, rmse, mnape
""")

code("""# --- Carga del CSV (búsqueda robusta de ruta) ---
CANDIDATOS = [
    "listings_modelo.csv",
    os.path.join("scraper_ags", "listings_modelo.csv"),
    "/Users/earvinzuniga/estudio-de-mercado/scraper_ags/listings_modelo.csv",
]
CSV = next((p for p in CANDIDATOS if os.path.exists(p)), CANDIDATOS[0])
df = pd.read_csv(CSV)
print("CSV:", CSV)
print("filas:", len(df), "| columnas:", list(df.columns))
df.head()
""")

code("""# --- Preprocesamiento ---
# 1) area_lote nula -> 0
df["area_lote"] = df["area_lote"].fillna(0.0)

# 2) eliminar terrenos (sin area_construida significativa)
antes = len(df)
df = df[df["tipo"] != "terreno"].copy()
print(f"Filas tras quitar terrenos: {len(df)} (eliminadas {antes - len(df)})")

# 3) one-hot de colonia con referencia = la MÁS FRECUENTE (drop de esa columna).
#    pandas drop_first=True dropea la primera alfabética; aquí se exige la más
#    frecuente como referencia, así que se dropea manualmente esa dummy.
colonia_referencia = df["colonia"].value_counts().idxmax()
col_dummies = pd.get_dummies(df["colonia"], prefix="colonia").astype(int)
col_dummies = col_dummies.drop(columns=[f"colonia_{colonia_referencia}"])

# 4) one-hot de tipo (drop_first -> referencia = 'casa', la más frecuente).
tipo_dummies = pd.get_dummies(df["tipo"], prefix="tipo", drop_first=True).astype(int)

NUMERICAS = ["area_construida", "banos", "area_lote"]
X = pd.concat([df[NUMERICAS].astype(float), col_dummies, tipo_dummies], axis=1)
y = df["precio"].astype(float)

n = len(df)
print("Colonias únicas:", df["colonia"].nunique())
print("Colonia de referencia (one-hot base):", colonia_referencia)
print("Features:", X.shape[1], "| Observaciones:", n)
print("Columnas tipo:", list(tipo_dummies.columns))
""")

code("""# --- Guard de dataset pequeño ---
DATASET_PEQUENO = n < N_GUARD
if DATASET_PEQUENO:
    print(f"⚠️  Dataset pequeño (n={n} < {N_GUARD}): resultados orientativos.")
    print(f"    Con {X.shape[1]} features y {n} obs, OLS está sobre-parametrizado")
    print(f"    ({int((df['colonia'].value_counts()==1).sum())} colonias con 1 sola obs). Interpretar con cautela.")
else:
    print(f"Dataset suficiente (n={n}).")
""")

code("""# --- Modelo 1: Regresión lineal OLS (línea base) ---
ols = LinearRegression()
ols.fit(X, y)
pred_ols = ols.predict(X)
r2_ols, rmse_ols, mnape_ols = metricas(y, pred_ols)

coef = pd.Series(ols.coef_, index=X.columns)
print(f"OLS  ->  R2={r2_ols:.4f}  RMSE={money(rmse_ols)}  MnAPE={mnape_ols:.2f}%  (in-sample)")
if DATASET_PEQUENO:
    print("⚠️  Dataset pequeño, resultados orientativos.")
""")

code("""# --- Tabla de coeficientes OLS con signo e interpretación ---
def interpretar(nombre, valor):
    a = abs(valor)
    if nombre == "area_construida":
        return f"cada m² construido {'suma' if valor >= 0 else 'resta'} ~{money(a)} al precio"
    if nombre == "banos":
        return f"cada baño {'suma' if valor >= 0 else 'resta'} ~{money(a)}"
    if nombre == "area_lote":
        return f"cada m² de lote {'suma' if valor >= 0 else 'resta'} ~{money(a)}"
    if nombre.startswith("tipo_"):
        t = nombre.replace("tipo_", "")
        return f"ser {t} vs. casa (ref.) {'suma' if valor >= 0 else 'resta'} ~{money(a)}"
    if nombre.startswith("colonia_"):
        c = nombre.replace("colonia_", "")
        return f"{c} vs. {colonia_referencia} (ref.): {'premium' if valor >= 0 else 'descuento'} ~{money(a)}"
    return ""

print(f"intercepto (β0): {money(ols.intercept_)}  [precio base: casa en {colonia_referencia}]")
print("-" * 90)
orden = NUMERICAS + list(tipo_dummies.columns)
for nombre in orden:
    v = coef[nombre]
    signo = "+" if v >= 0 else "-"
    print(f"{nombre:22} {signo}{money(abs(v)):>14} | {interpretar(nombre, v)}")
print(f"... {len(col_dummies.columns)} ajustes de colonia (γ). Mayores premium/descuento:")
col_coef = coef[list(col_dummies.columns)].sort_values(ascending=False)
for nombre in list(col_coef.index[:3]) + list(col_coef.index[-3:]):
    v = coef[nombre]
    print(f"   {nombre:40} {'+' if v >= 0 else '-'}{money(abs(v)):>12} | {interpretar(nombre, v)}")
""")

code("""# --- Modelo 2: Random Forest ---
rf = RandomForestRegressor(n_estimators=300, random_state=0, n_jobs=-1)
rf.fit(X, y)
pred_rf = rf.predict(X)
r2_rf, rmse_rf, mnape_rf = metricas(y, pred_rf)
print(f"RF   ->  R2={r2_rf:.4f}  RMSE={money(rmse_rf)}  MnAPE={mnape_rf:.2f}%  (in-sample)")
if DATASET_PEQUENO:
    print("⚠️  Dataset pequeño, resultados orientativos (RF in-sample sobreajusta).")

print("\\nFeature importance del Random Forest (top 10):")
imp = pd.Series(rf.feature_importances_, index=X.columns).sort_values(ascending=False)
for nombre, val in imp.head(10).items():
    print(f"   {nombre:40} {val:.3f}")
""")

code("""# --- Modelo 3: MLP (con guard de dataset pequeño) ---
if DATASET_PEQUENO:
    print(f"⚠️  Dataset pequeño (n={n} < {N_GUARD}): MLP con arquitectura reducida; orientativo.")
    arquitectura = (16,)
else:
    arquitectura = (64, 32)

mlp = make_pipeline(
    StandardScaler(),
    MLPRegressor(hidden_layer_sizes=arquitectura, max_iter=3000,
                 random_state=0, early_stopping=False),
)
mlp.fit(X, y)
pred_mlp = mlp.predict(X)
r2_mlp, rmse_mlp, mnape_mlp = metricas(y, pred_mlp)
print(f"MLP  ->  R2={r2_mlp:.4f}  RMSE={money(rmse_mlp)}  MnAPE={mnape_mlp:.2f}%  (in-sample)")
if DATASET_PEQUENO:
    print("⚠️  Dataset pequeño, resultados orientativos.")
""")

code("""# --- Gráfico: precio real vs precio estimado (3 modelos) ---
fig, axes = plt.subplots(1, 3, figsize=(15, 4.5), sharey=True)
for ax, (nombre, pred, r2v) in zip(axes, [
        ("OLS", pred_ols, r2_ols), ("Random Forest", pred_rf, r2_rf), ("MLP", pred_mlp, r2_mlp)]):
    ax.scatter(y / 1e6, pred / 1e6, alpha=0.6, edgecolor="k", linewidth=0.3)
    lims = [min(y.min(), pred.min()) / 1e6, max(y.max(), pred.max()) / 1e6]
    ax.plot(lims, lims, "r--", linewidth=1)
    ax.set_title(f"{nombre}  (R²={r2v:.3f})")
    ax.set_xlabel("Precio real (M MXN)")
axes[0].set_ylabel("Precio estimado (M MXN)")
fig.suptitle(f"Precio real vs. estimado — datos reales AGS (n={n}, in-sample)")
plt.tight_layout()
plt.savefig("scatter_modelos_ags.png", dpi=110, bbox_inches="tight")
plt.show()
""")

code("""# --- Resumen de colonias y referencia ---
print(f"Colonias únicas en el modelo: {df['colonia'].nunique()}")
print(f"Colonia de referencia (γ=0):  {colonia_referencia} ({int((df['colonia'] == colonia_referencia).sum())} observaciones)")
print(f"Colonias con una sola observación: {int((df['colonia'].value_counts() == 1).sum())} (sus γ son poco fiables)")
""")

code("""# --- Exportar coeficientes OLS como JSON (formato de la spec del desarrollador) ---
ajuste_colonia = {}
for nombre in col_dummies.columns:
    ajuste_colonia[nombre.replace("colonia_", "")] = round(float(coef[nombre]), 2)
# La colonia de referencia tiene ajuste 0 por construcción; se incluye explícito.
ajuste_colonia[colonia_referencia] = 0.0

coeficientes = {
    "intercepto": round(float(ols.intercept_), 2),
    "area_construida": round(float(coef["area_construida"]), 2),
    "banos": round(float(coef["banos"]), 2),
    "area_lote": round(float(coef["area_lote"]), 2),
    "tipo_departamento": round(float(coef.get("tipo_departamento", 0.0)), 2),
    "ajuste_colonia": ajuste_colonia,
    "colonia_referencia": colonia_referencia,
    "n_entrenamiento": int(n),
    "r2": round(float(r2_ols), 4),
    "rmse": round(float(rmse_ols), 2),
    "mnape": round(float(mnape_ols), 2),
    "fecha_calibracion": FECHA_CALIBRACION,
}

with open("coeficientes_ags_real.json", "w", encoding="utf-8") as f:
    json.dump(coeficientes, f, ensure_ascii=False, indent=2)

print("✅ Exportado coeficientes_ags_real.json")
print(json.dumps(coeficientes, ensure_ascii=False, indent=2)[:1200], "...")
""")

code("""# --- Resumen comparativo de los 3 modelos ---
print("=" * 60)
print(f"MÉTRICAS (in-sample, n={n})")
print("=" * 60)
print(f"{'MODELO':14} {'R²':>8} {'RMSE':>16} {'MnAPE':>10}")
print("-" * 60)
for nombre, r2v, rmsev, mnapev in [
        ("OLS", r2_ols, rmse_ols, mnape_ols),
        ("RandomForest", r2_rf, rmse_rf, mnape_rf),
        ("MLP", r2_mlp, rmse_mlp, mnape_mlp)]:
    print(f"{nombre:14} {r2v:8.4f} {money(rmsev):>16} {mnapev:9.2f}%")
print("-" * 60)
print("Métrica principal: MnAPE (error mediano porcentual).")
if DATASET_PEQUENO:
    print(f"⚠️  Dataset pequeño (n={n} < {N_GUARD}): resultados orientativos.")
""")

md("""### Mejora 1 — Agrupar colonias raras (<3 obs → "Otras")  ·  Mejora 2 — Validación cruzada K=5

El OLS anterior estaba sobre-parametrizado (60 features / 88 obs, 39 colonias con 1 sola
observación → γ absurdos de hasta $41M). Aquí:
1. Se agrupan las colonias con **menos de 3 observaciones** en una categoría `"Otras"`.
2. Se evalúa con **validación cruzada 5-fold (out-of-sample)** — el MnAPE OOS es el número
   real que decide usabilidad.

El `coeficientes_ags_real.json` final se re-exporta con el **OLS de colonias agrupadas**
y métricas **out-of-sample**.
""")

code("""# --- Mejora 1: agrupar colonias con < 3 observaciones en "Otras" ---
MIN_OBS = 3
conteo = df["colonia"].value_counts()
raras = conteo[conteo < MIN_OBS].index
df["colonia_agrupada"] = df["colonia"].where(~df["colonia"].isin(raras), "Otras")

n_antes = df["colonia"].nunique()
n_despues = df["colonia_agrupada"].nunique()
print(f"Colonias antes de agrupar:                 {n_antes}")
print(f"Colonias después (>= {MIN_OBS} obs propias + 'Otras'): {n_despues}")
print(f"Observaciones absorbidas en 'Otras':       {int((df['colonia_agrupada'] == 'Otras').sum())}")
print("Categorías resultantes:", sorted(df["colonia_agrupada"].unique()))

# Referencia = categoría más frecuente (regla del modelo).
ref_g = df["colonia_agrupada"].value_counts().idxmax()
colg_dummies = pd.get_dummies(df["colonia_agrupada"], prefix="colonia").astype(int)
colg_dummies = colg_dummies.drop(columns=[f"colonia_{ref_g}"])
Xg = pd.concat([df[NUMERICAS].astype(float), colg_dummies, tipo_dummies], axis=1)
print(f"\\nColonia de referencia (γ=0): {ref_g}")
print(f"Features ahora: {Xg.shape[1]}  (antes {X.shape[1]})  |  observaciones: {n}")
""")

code("""# --- OLS con colonias agrupadas: coeficientes menos extremos ---
ols_g = LinearRegression().fit(Xg, y)
coef_g = pd.Series(ols_g.coef_, index=Xg.columns)

print(f"intercepto (β0): {money(ols_g.intercept_)}  [casa en {ref_g}]")
print("-" * 70)
for nombre in NUMERICAS + list(tipo_dummies.columns):
    v = coef_g[nombre]
    print(f"{nombre:20} {'+' if v >= 0 else '-'}{money(abs(v)):>14}")
print("\\nAjustes de colonia γ (agrupadas, todos):")
for nombre, v in coef_g[list(colg_dummies.columns)].sort_values(ascending=False).items():
    c = nombre.replace("colonia_", "")
    print(f"  {c:42} {'+' if v >= 0 else '-'}{money(abs(v)):>14}")

gmax_antes = float(coef[list(col_dummies.columns)].abs().max())
gmax_desp = float(coef_g[list(colg_dummies.columns)].abs().max())
print(f"\\nMáx |γ colonia|:  antes {money(gmax_antes)}  ->  después {money(gmax_desp)}")
print("(coeficientes mucho menos extremos al quitar las colonias de 1 sola observación)")
""")

code("""# --- Mejora 2: validación cruzada 5-fold (out-of-sample) para OLS y RF ---
from sklearn.model_selection import KFold

def cv_evaluar(factory, X, y, k=5):
    kf = KFold(n_splits=k, shuffle=True, random_state=0)
    r2s, rmses, mnapes = [], [], []
    for tr, te in kf.split(X):
        m = factory().fit(X.iloc[tr], y.iloc[tr])
        pred = m.predict(X.iloc[te])
        a, b, c = metricas(y.iloc[te], pred)
        r2s.append(a); rmses.append(b); mnapes.append(c)
    return (float(np.mean(r2s)), float(np.mean(rmses)),
            float(np.mean(mnapes)), float(np.std(mnapes)))

cv_ols = cv_evaluar(lambda: LinearRegression(), Xg, y)
cv_rf = cv_evaluar(lambda: RandomForestRegressor(n_estimators=300, random_state=0, n_jobs=-1), Xg, y)

print("=" * 66)
print("VALIDACIÓN CRUZADA 5-fold — OUT-OF-SAMPLE (colonias agrupadas)")
print("=" * 66)
print(f"{'MODELO':14}{'R² OOS':>10}{'RMSE OOS':>17}{'MnAPE OOS':>14}")
print("-" * 66)
for nombre, (r2v, rmsev, mnapev, mnstd) in [("OLS", cv_ols), ("RandomForest", cv_rf)]:
    print(f"{nombre:14}{r2v:10.3f}{money(rmsev):>17}{mnapev:10.2f}% ±{mnstd:4.1f}")
print("-" * 66)
print(f"➡️  MnAPE out-of-sample del Random Forest: {cv_rf[2]:.2f}%  (número que decide usabilidad)")
if n < N_GUARD:
    print(f"⚠️  Dataset pequeño (n={n} < {N_GUARD}): aún orientativo; idealmente acumular más datos.")
""")

code("""# --- Re-exportar coeficientes_ags_real.json (OLS agrupado + métricas OOS) ---
ajuste_colonia_g = {}
for nombre in colg_dummies.columns:
    ajuste_colonia_g[nombre.replace("colonia_", "")] = round(float(coef_g[nombre]), 2)
ajuste_colonia_g[ref_g] = 0.0  # referencia, γ=0

r2_oos, rmse_oos, mnape_oos, _ = cv_ols  # métricas OUT-OF-SAMPLE del OLS agrupado

coeficientes = {
    "intercepto": round(float(ols_g.intercept_), 2),
    "area_construida": round(float(coef_g["area_construida"]), 2),
    "banos": round(float(coef_g["banos"]), 2),
    "area_lote": round(float(coef_g["area_lote"]), 2),
    "tipo_departamento": round(float(coef_g.get("tipo_departamento", 0.0)), 2),
    "ajuste_colonia": ajuste_colonia_g,
    "colonia_referencia": ref_g,
    "n_entrenamiento": int(n),
    "r2": round(float(r2_oos), 4),
    "rmse": round(float(rmse_oos), 2),
    "mnape": round(float(mnape_oos), 2),
    "fecha_calibracion": FECHA_CALIBRACION,
}

with open("coeficientes_ags_real.json", "w", encoding="utf-8") as f:
    json.dump(coeficientes, f, ensure_ascii=False, indent=2)

print("✅ Re-exportado coeficientes_ags_real.json")
print("   (OLS con colonias agrupadas; r2/rmse/mnape son OUT-OF-SAMPLE 5-fold)")
print(json.dumps(coeficientes, ensure_ascii=False, indent=2))
""")

nb["cells"] = cells
nb["metadata"] = {
    "kernelspec": {"display_name": "Python 3", "language": "python", "name": "python3"},
    "language_info": {"name": "python", "version": "3.9"},
}
with open("Prediccion_Vivienda_ML.ipynb", "w", encoding="utf-8") as f:
    nbf.write(nb, f)
print(f"Notebook escrito: Prediccion_Vivienda_ML.ipynb ({len(cells)} celdas)")

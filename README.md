# Roadmap Planner

Aplicação web visual para planejamento de roadmap de engenharia de software. Calcula automaticamente o cronograma respeitando dependências, dias úteis e disponibilidade individual de cada desenvolvedor.

> **Sem backend, sem build, sem instalação.** Funciona abrindo `index.html` direto no navegador. Os dados ficam em arquivos JSON na sua máquina (versionáveis por git).

---

## Começando

### Requisitos

- **Chrome ou Edge** (versão recente). Firefox/Safari **não funcionam** porque a app usa a [File System Access API](https://developer.mozilla.org/en-US/docs/Web/API/File_System_Access_API) para ler e gravar os JSONs em disco.
- Nenhum servidor, Node, npm ou build. É só abrir o HTML.

### Primeira vez

1. Clone o repositório.
2. Abra `index.html` (duplo clique).
3. Você verá a tela **"Bem-vindo ao Roadmap Planner"** com um botão **Conectar pasta de dados**.
4. Clique no botão e selecione a pasta `database/` do projeto (ou qualquer outra pasta — a app cria os JSONs se não existirem).
5. Pronto. A partir desse momento, toda alteração é gravada automaticamente em disco.

### Próximas vezes

O navegador lembra da permissão da pasta dentro da mesma sessão. Quando a permissão expirar (geralmente ao reabrir o browser), a tela inicial mostra **"Reconectar pasta"** — um clique e está conectado de novo, sem reescolher pasta.

---

## Como funciona

### Estrutura conceitual

```
Feature  ─── tem várias ──>  Task  ─── alocada para ──>  Developer(s)
                              │
                              └── pode depender de outras Tasks
```

- **Feature** é a unidade de entrega (ex.: "Checkout", "Login"). Sua estimativa em dias é **somada automaticamente** das tarefas filhas — você não edita esse número diretamente.
- **Task** é o trabalho concreto. Tem estimativa em dias, status, prioridade, devs alocados, dependências e (opcionalmente) datas forçadas.
- **Developer** representa um membro da squad. Tem senioridade, dias da semana disponíveis, workload (%) e capacidade semanal em horas.

### O scheduler

Sempre que você muda qualquer coisa, todas as datas são recalculadas. O algoritmo:

1. **Ordena as tarefas por `executionOrder`** (você define a prioridade arrastando na lista).
2. **Para cada tarefa**, calcula a primeira janela possível:
   - Após o fim de **todas as dependências**
   - Depois da **data forçada de início** (se houver)
   - Quando **todos os devs alocados estão livres** (usa o calendário de ocupação real, dia útil a dia útil)
3. **Backfilling**: se uma tarefa de alta prioridade fica bloqueada esperando recursos, o scheduler permite que tarefas posteriores **encaixem em gaps** do calendário do dev — assim ninguém fica ocioso sem necessidade.
4. **Fim forçado** (`endDate`) tem prioridade absoluta — a data não move, e o início é calculado *para trás* em dias úteis. Conflitos com deps ou disponibilidade são sinalizados visualmente.

### Paralelismo

Quando uma tarefa tem **N devs alocados**, sua duração é `ceil(estimateDays / N)`. Ela só inicia quando **todos** estão simultaneamente livres.

### Dias úteis e calendário

Configurado em **Configurações** → "Calendário de trabalho". Por padrão, segunda a sexta. Cada dev pode ter sua própria lista de dias disponíveis (ex.: alguém que só trabalha de seg-qui), que é considerada no cálculo de **capacidade**, mas o scheduler do timeline usa o calendário global do projeto.

---

## Views

| Tela | Para que serve |
|---|---|
| **Dashboard** | KPIs do projeto, capacidade semanal vs demanda, distribuição por status, estimativa por feature, próximas tarefas |
| **Features** | CRUD das features. Cada card mostra estimativa total auto-somada, progresso, contagem de tarefas |
| **Tarefas** | CRUD das tarefas. Visualização em lista (com drag-and-drop pra reordenar) ou kanban (com drag entre colunas pra mudar status) |
| **Timeline** | Gantt visual com zooms (dia/semana/mês/trimestre). Mostra dependências, devs alocados, conflitos, datas pinadas, fins de semana destacados |
| **Capacidade** | Heatmap semanal de utilização. Sinaliza semanas sobrecarregadas |
| **Squad** | CRUD de desenvolvedores |
| **Configurações** | Nome do projeto, data de início, horas/dia, dias úteis, tema, persistência em disco, backup |

---

## Persistência e compartilhamento via git

Os dados vivem em **4 arquivos JSON** na pasta conectada:

```
database/
├── settings.json       # nome, data início, dias úteis, tema, etc.
├── features.json       # array de features
├── developers.json     # array de devs
└── tasks.json          # array de tasks
```

Cada um é **legível e editável manualmente**. Bom para:

- **Versionar com git**: cada commit é o estado do roadmap naquele momento. Diffs claros.
- **Compartilhar com o time**: outra pessoa abre a mesma pasta e vê os mesmos dados.
- **Backup**: copia a pasta. Pronto.
- **Edição em massa**: dá pra editar um JSON num editor de texto se for mais rápido (a app relê do disco quando você reabre).

### Workflow sugerido com git

```bash
git pull                          # pega as últimas mudanças da equipe
# ... edita o roadmap pela app ...
git status                        # vê quais JSONs mudaram
git add database/
git commit -m "Adiciona feature X, atualiza prazos"
git push
```

### Recarregar do disco

Se outra pessoa atualizou os JSONs (você fez `git pull`), abra **Configurações** → **Persistência em disco** → **Recarregar do disco**.

---

## Atalhos úteis

| Ação | Onde |
|---|---|
| Reordenar tarefas | Arrasta na lista pela "alça" (ícone ⠿) |
| Mudar status | Arrasta o card entre colunas no kanban |
| Pinar data | No formulário da tarefa: **Início forçado** ou **Fim forçado** |
| Alocar devs | No formulário da tarefa: marca os devs no picker |
| Importar / Exportar JSON único | Ícones no topo (☁ download / upload) — útil pra backup completo |

---

## Indicadores visuais no Timeline

- **Barra colorida** = cor da feature
- **Borda tracejada amarela + 📌** = fim da tarefa foi forçado manualmente
- **Borda tracejada azul** = início forçado
- **Hachura diagonal vermelha** = tarefa bloqueada
- **Borda vermelha sólida** = conflito (data pinada incompatível com deps ou disponibilidade)
- **Linha roxa vertical** = hoje
- **Faixas hachuradas claras** = fins de semana

Passe o mouse sobre qualquer barra pra ver tooltip detalhado com datas, devs, conflitos e descrição.

---

## Estrutura do projeto

```
Roadmap-Planner/
├── index.html              # entrada — abre direto no browser
├── app.js                  # toda a lógica (estado, scheduler, views, persistência)
├── styles.css              # tema dark/light, glassmorphism, animações
├── README.md               # este arquivo
├── spec.md                 # especificação original do projeto
├── tarefas.txt             # notas de planejamento
├── .gitignore
└── database/               # dados do projeto (versionados)
    ├── settings.json
    ├── features.json
    ├── developers.json
    └── tasks.json
```

---

## Stack técnica

Carregada via CDN (sem build):

- **TailwindCSS** — utility classes (usado pontualmente)
- **DayJS** — manipulação de datas
- **Chart.js** — gráficos do dashboard
- **SortableJS** — drag-and-drop
- **Lucide** — ícones SVG
- **File System Access API** — leitura/escrita em disco (nativo do browser)
- **IndexedDB** — guarda o handle da pasta entre sessões

---

## FAQ

**Não consigo conectar a pasta — só vejo download.**
Você está em Firefox/Safari. Use Chrome ou Edge.

**Apertei reset e perdi tudo.**
Os JSONs em disco continuam intactos. Vai em **Configurações → Recarregar do disco**.

**Como crio uma nova máquina?**
1. Clona o repo.
2. Abre `index.html`.
3. Conecta na pasta `database/`.
4. Os dados aparecem.

**Posso editar os JSONs no editor de texto?**
Sim. Mas feche a aba da app antes (ou pelo menos clique **Recarregar do disco** depois).

**A tarefa não está começando quando o dev fica livre.**
Ela pode estar bloqueada por outra restrição: dependência ainda em execução, outro dev co-alocado ocupado, ou data forçada. Passe o mouse na barra do Gantt — o tooltip mostra exatamente o motivo.

# Desafio Técnico BAMAQ

Aplicação para recebimento e processamento assíncrono de transações financeiras, desenvolvida como parte do desafio técnico para a vaga de Desenvolvedor Full Stack.

O projeto permite criar transações, consultar seu status e realizar uma análise de risco simulada. O processamento é feito em segundo plano, utilizando MySQL para persistência e Redis com BullMQ para mensageria.

## 1. Tecnologias utilizadas

### Backend

- Node.js 24
- TypeScript
- NestJS
- Prisma ORM
- MySQL 8.4
- Redis
- BullMQ
- Vitest

### Frontend

- React
- TypeScript
- Vite
- Tailwind CSS
- shadcn/ui
- Axios

### Infraestrutura

- Docker Compose
- Yarn 4 (Workspaces)

## 2. Estrutura do projeto

O projeto foi organizado em um monorepo utilizando Yarn Workspaces.

```text
apps/
  api/           API responsável pelas transações
  worker/        Processamento assíncrono e recuperação
  web/           Interface React

packages/
  database/      Schema Prisma, migrations e acesso ao banco
```

A API e o Worker são aplicações independentes e podem ser executados separadamente.

## 3. Arquitetura

### Diagrama de arquitetura

![Diagrama de arquitetura](docs/architecture.drawio.png)

O fluxo principal funciona da seguinte forma:

1. O frontend envia uma solicitação para a API.
2. A API valida os dados e cria uma transação com status PENDING.
3. A transação e seu evento são armazenados no banco MySQL em uma mesma transaction.
4. O Outbox Publisher consulta os eventos pendentes e os publica no BullMQ.
5. O Worker recebe a mensagem e executa a análise de risco.
6. O resultado é persistido no MySQL.
7. O frontend acompanha o status da transação por consultas periódicas à API.

Foi utilizado o padrão Transactional Outbox para evitar a perda de eventos caso a persistência no banco seja concluída, mas a publicação no Redis falhe.

O Outbox Publisher executa verificações periódicas e tenta publicar novamente os eventos que ainda não foram publicados.

### Estados das transações

| Status     | Descrição                                   |
| ---------- | ------------------------------------------- |
| PENDING    | Transação criada e aguardando processamento |
| PROCESSING | Transação em processamento                  |
| APPROVED   | Transação aprovada pela análise de risco    |
| REJECTED   | Transação rejeitada pela análise de risco   |
| FAILED     | Falha definitiva no processamento           |

## 4. Pré-requisitos

Para executar o projeto localmente, são necessários:

- Node.js 24
- Yarn 4
- Docker e Docker Compose

## 5. Instalação e execução

### 5.1. Instalar as dependências

Na raiz do projeto:

```bash
yarn install
```

### 5.2. Configurar o ambiente

Crie o arquivo `.env` na raiz do projeto com as seguintes variáveis:

```dotenv
NODE_ENV=development
PORT=3000

DATABASE_URL=mysql://bamaq:bamaq_dev_password@localhost:3307/bamaq

REDIS_HOST=localhost
REDIS_PORT=6379
```

Essas credenciais são utilizadas apenas no ambiente local de desenvolvimento.

### 5.3. Iniciar MySQL e Redis

```bash
docker compose up -d
```

Os serviços rodarão em:

| Serviço | Endereço       |
| ------- | -------------- |
| MySQL   | localhost:3307 |
| Redis   | localhost:6379 |

### 5.4. Preparar o banco de dados

Gerar o Prisma Client:

```bash
yarn workspace @bamaq/database db:generate
```

Aplicar as migrations existentes:

```bash
yarn workspace @bamaq/database db:deploy
```

Buildar o pacote compartilhado:

```bash
yarn workspace @bamaq/database build
```

### 5.5. Iniciar a API

```bash
yarn workspace @bamaq/api start:dev
```

A API estará rodando em:

`http://localhost:3000`

### 5.6. Iniciar o Worker

Em outro terminal:

```bash
yarn workspace @bamaq/worker start:dev
```

O Worker é responsável pelo consumo das mensagens, análise de risco e recuperação de transações pendentes.

### 5.7. Iniciar o frontend

Em outro terminal:

```bash
yarn workspace @bamaq/web dev
```

O frontend rodará em:

`http://localhost:5173`

## 6. Endpoints

### 6.1. Criar transação

`POST /transactions`

Exemplo:

```bash
curl -X POST http://localhost:3000/transactions \
  -H "Content-Type: application/json" \
  -d '{
    "customer_id": "customer-123",
    "value": 1500
  }'
```

Resposta HTTP 202:

```json
{
  "id": "550e8400-e29b-41d4-a716-446655440000",
  "status": "PENDING"
}
```

A API retorna antes da conclusão do processamento.

### 6.2. Consultar transação

`GET /transactions/:id`

Exemplo:

```bash
curl http://localhost:3000/transactions/550e8400-e29b-41d4-a716-446655440000
```

Resposta:

```json
{
  "id": "550e8400-e29b-41d4-a716-446655440000",
  "customer_id": "customer-123",
  "value": "1500.00",
  "status": "APPROVED"
}
```

Caso a transação não exista, a API retorna HTTP 404.

Entradas invalidas são rejeitadas com HTTP 400.

## 7. Simulação da análise de risco

A análise de risco foi implementada como um serviço simulado dentro do Worker.

O comportamento pode ser controlado pelo identificador do cliente, permitindo testar diferentes cenários sem depender de uma API externa.

| customer_id      | Comportamento                                      |
| ---------------- | -------------------------------------------------- |
| customer-123     | Aprovação                                          |
| risk-reject      | Rejeição                                           |
| risk-transient   | Falha na primeira tentativa e aprovação na segunda |
| risk-unavailable | Indisponibilidade durante todas as tentativas      |
| risk-timeout     | Simulação de timeout                               |
| risk-slow        | Simulação de resposta lenta                        |

Exemplo para simular uma falha temporária:

```bash
curl -X POST http://localhost:3000/transactions \
  -H "Content-Type: application/json" \
  -d '{
    "customer_id": "risk-transient",
    "value": 1500
  }'
```

A primeira tentativa falha. O BullMQ realiza uma nova tentativa e a transação é aprovada.

## 8. Confiabilidade e tratamento de falhas

### 8.1. Transactional Outbox

A criação da transação e o registro do evento são realizados na mesma transação do MySQL.

Isso evita que uma transação seja persistida sem o registro do evento necessário ao processamento.

O Outbox Publisher consulta os eventos pendentes a cada 2 segundos e realiza a publicação no BullMQ.

Caso o Redis esteja indisponível, o evento permanece no banco para uma nova tentativa de publicação.

### 8.2. Idempotência

Antes de processar uma mensagem, o Worker consulta e bloqueia a transação no MySQL utilizando uma transação com `SELECT FOR UPDATE`.

A transação recebe um token de processamento e um prazo de validade.

Se a transação já estiver finalizada, uma nova entrega da mensagem é ignorada.

Isso impede que mensagens duplicadas provoquem um novo processamento de transações já concluídas.

### 8.3. Retry

O processamento utiliza até 3 tentativas, com backoff exponencial iniciado em 5 segundos.

Falhas temporárias permitem novas tentativas.

Uma rejeição de risco é tratada como resultado de negócio, não como falha técnica.

Após o esgotamento das tentativas, a transação recebe o status FAILED.

### 8.4. Recuperação automática

O Worker possui um serviço de recuperação executado periodicamente.

Esse serviço identifica transações com processamento expirado ou pendências que não foram concluídas.

A recuperação utiliza os eventos publicados para localizar ou recriar os jobs necessários.

O número de tentativas de recuperação também é limitado para evitar reprocessamentos indefinidos.

### 8.5. Reprocessamento manual

Foi criado um script para reprocessar transações que terminaram com status FAILED.

O comando deve ser executado na raiz do projeto, com o identificador da transação:

```bash
node --env-file=.env.integration \
  apps/worker/scripts/replay-transaction.js \
  UUID_DA_TRANSACAO --confirm
```

Esse exemplo utiliza o ambiente de integração.

O script:

1. Consulta a transação no MySQL.
2. Verifica se o status é FAILED.
3. Localiza o evento publicado no Outbox.
4. Verifica o estado do job no BullMQ.
5. Reabre a transação como PENDING.
6. Reinicia os contadores de tentativas.
7. Reagenda o processamento.

O replay é restrito aos ambientes locais configurados no script. Transações aprovadas ou rejeitadas não podem ser reabertas pelo comando.

Se a falha original continuar ocorrendo, a transação poderá retornar ao status FAILED.

O reprocessamento manual foi validado com uma transação que esgotou as três tentativas.

## 9. Testes automatizados

Foram implementados testes automatizados utilizando Vitest.

### 9.1. Testes unitários

API:

```bash
yarn workspace @bamaq/api test
```

Worker:

```bash
yarn workspace @bamaq/worker test
```

Os testes unitários utilizam mocks para isolar as dependências e validar o comportamento dos serviços e repositórios.

Cenários testados são:

- Validação dos dados de entrada.
- Criação e consulta de transações.
- Publicação de eventos.
- Falhas de publicação.
- Processamento duplicado.
- Aprovação e rejeição.
- Falhas temporárias e definitivas.
- Limite de tentativas.
- Recuperação automática.

### 9.2. Testes de integração

Os testes de integração utilizam MySQL e Redis reais, executados em containers separados do ambiente de desenvolvimento.

O ambiente utiliza:

| Serviço | Porta |
| ------- | ----- |
| MySQL   | 3308  |
| Redis   | 6380  |
| API     | 3100  |

Iniciar a infraestrutura:

```bash
docker compose -p bamaq-integration \
  -f docker-compose.test.yml up -d --wait
```

Criar o arquivo `.env.integration` a partir do exemplo:

```bash
cp .env.integration.example .env.integration
```

Aplicar as migrations:

```bash
yarn workspace @bamaq/database db:test:deploy
```

Iniciar a API com o ambiente de integração:

```bash
set -a
source .env.integration
set +a

yarn workspace @bamaq/api start:dev
```

Em outro terminal, iniciar o Worker:

```bash
set -a
source .env.integration
set +a

yarn workspace @bamaq/worker start:dev
```

Em um terceiro terminal, executar os testes:

```bash
set -a
source .env.integration
set +a

yarn workspace @bamaq/worker test:integration
```

Os testes de integração verificam:

1. Criação e processamento completo de uma transação.
2. Idempotência na reentrega sequencial de mensagens.
3. Recuperação após falha temporária.
4. Reprocessamento manual de uma transação FAILED.
5. Bloqueio de replay de transações aprovadas.
6. Rejeição de replay para transações inexistentes.
7. Obrigatoriedade da confirmação explícita.

Os testes de integração dependem da API e do Worker em execução e utiliza dados reais no banco de testes.

## 10. Frontend

O frontend foi desenvolvido em React com TypeScript.

As funcionalidades disponíveis são:

- Criação de transações.
- Validação dos campos do formulário.
- Exibição do identificador e status inicial.
- Consulta de transações pelo UUID.
- Atualização automática do status.
- Exibição de erros e estados de carregamento.

A consulta automática é realizada a cada 2 segundos enquanto a transação não estiver em um estado final.

A interface utiliza componentes do shadcn/ui e estilos com Tailwind CSS.

## 11. Observabilidade

A aplicação utiliza logs do NestJS para registrar eventos importantes do processamento.

Os logs incluem o identificador da transação, resultados da análise de risco, falhas e tentativas de recuperação.

Também são registradas falhas na publicação de eventos e no processamento das mensagens.

Os logs são gerados em formato JSON utilizando o ConsoleLogger do NestJS, contendo nível, contexto, timestamp e mensagem. Os eventos relacionados ao processamento incluem o identificador da transação.

## 12. Escalabilidade

A separação entre API e Worker permite aumentar a quantidade de consumidores sem precisar replicar toda a aplicação.

Para suportar um volume maior, como 10.000 eventos por minuto, seria necessário avaliar:

- Execução de múltiplas instâncias do Worker.
- Ajustes na concorrência dos consumidores.
- Quantidade de conexões disponíveis no MySQL.
- Publicação de eventos em lotes pelo Outbox Publisher.
- Capacidade do Redis e tempo médio de processamento das mensagens.

Os mecanismos de lock no MySQL e controle de processamento ajudam a evitar que uma mesma transação seja processada simultaneamente por consumidores diferentes.

A aplicação não foi submetida a testes de carga nesse volume, portanto seria necessário validar esses pontos antes de utilizá-la em produção.

## 13. Decisões técnicas

### BullMQ

O BullMQ foi escolhido pela integração com Node.js e NestJS, além do suporte a retries, backoff e processamento distribuído. Para o escopo do desafio, não considerei necessário utilizar Kafka, pois o objetivo principal era o processamento assíncrono de jobs, sem necessidade de retenção histórica e consumo independente dos mesmos eventos por vários sistemas.

### MySQL e Prisma

O MySQL é utilizado como fonte principal dos dados das transações.
O Prisma foi escolhido para facilitar o acesso ao banco, migrations e tipagem.
Nas operações que exigem controle de concorrência, foram utilizadas transações e locks do MySQL.

### Transactional Outbox

O Outbox foi utilizado para evitar uma dependência direta entre a conclusão da gravação no MySQL e a disponibilidade imediata do Redis.

### Separação entre API e Worker

A API é responsável por receber e consultar transações.

O Worker executa o processamento assíncrono e a recuperação.

Essa separação permite que os dois componentes sejam executados e escalados de forma independente.

### Frontend com atualização periódica

Foi utilizado polling em vez de WebSocket pela simplicidade da implementação e pelo escopo da aplicação.

### Ordenação de eventos

Atualmente, cada transação é processada de forma independente, utilizando seu identificador para controlar o processamento. Por isso, não existe necessidade de garantir uma ordem global entre as mensagens.

Caso fossem implementados múltiplos eventos para uma mesma transação, seria necessário garantir que fossem processados na ordem correta, utilizando o identificador da transação e uma sequência de eventos.

### Versionamento de eventos

Atualmente, os eventos são utilizados apenas para iniciar o processamento das transações.

Caso outros sistemas passassem a consumir esses eventos, seria interessante adicionar um campo de versão ao payload, permitindo evoluir sua estrutura sem quebrar a compatibilidade com os consumidores existentes.

### Notificação de outros sistemas

A notificação de outros sistemas sobre mudanças de status não foi implementada, pois é um requisito opcional na parte prática do desafio.

Como evolução, o Worker poderia registrar eventos como `TransactionApproved`, `TransactionRejected` e `TransactionFailed` no Outbox, na mesma transação do banco que atualiza o status.

Esses eventos seriam publicados posteriormente na mensageria, permitindo que outros sistemas fossem notificados sem precisar consultar diretamente o MySQL.

Para garantir que cada sistema receba os eventos de forma independente, seria necessário definir uma estratégia de distribuição das mensagens, como filas específicas para cada consumidor.

## 14. Limitações conhecidas

- A análise de risco é simulada, sem integração com um serviço externo real.
- O processamento com múltiplas instâncias do Worker ainda não foi validado por testes de concorrência.
- O replay manual está disponível apenas nos ambientes locais configurados, sem controle de acesso ou auditoria para produção.
- Não foram implementados testes de carga, métricas ou tracing distribuído.
- A publicação de eventos de mudança de status para sistemas externos não foi implementada.

## 15. Uso de Inteligência Artificial

Durante o desenvolvimento, utilizei principalmente o autocomplete do Cursor para auxiliar na escrita do código.

Também utilizei o ChatGPT para consultas técnicas e esclarecimento de dúvidas, principalmente na elaboração dos testes de integração.

A geração de código por IA foi utilizada na estilização do frontend, com a orientação de não modificar a lógica que eu havia desenvolvido manualmente.

# NexoPlan

Gerenciador de tarefas full stack com autenticação, dados por usuário e painel administrativo.

## Laboratório de caminho crítico

O [laboratório de planejamento](planning/README.md) calcula a duração mínima de um projeto, identifica o caminho crítico e mostra a folga de cada tarefa. Funciona pela linha de comando com Node.js 22, sem instalar dependências, e roda separado do app publicado, sem acessar contas ou banco de dados.

## Demonstração

**Aplicação:** https://taskflow-backend-rosy.vercel.app (o endereço antigo oenzoa-taskflow.web.app redireciona para ele)

## Acesso demo

> O acesso de demonstração está **temporariamente indisponível**. A aplicação segue no ar no endereço acima; esta seção será atualizada quando a credencial demo estiver ativa novamente.

O acesso administrativo é interno e não possui credencial pública.

## Capturas de tela

![Tela de entrada do NexoPlan](docs/screenshots/login.png)

## Sobre

Projeto de portfólio desenvolvido para praticar autenticação, isolamento de dados por usuário e publicação em nuvem. Cada usuário enxerga exclusivamente as próprias tarefas. O painel administrativo é separado e restrito por papel.

## Funcionalidades principais

- Cadastro e login de usuários.
- Sessão autenticada por cookie HttpOnly.
- Tarefas separadas por usuário.
- Adicionar, concluir, excluir e filtrar tarefas.
- Indicador de progresso.
- Painel administrativo com visão geral e gestão de usuários ativos/inativos.
- Exclusão definitiva da conta pela própria interface.
- Interface responsiva.

## Tecnologias

**Frontend:** HTML5, CSS3, JavaScript.

**Backend:** Node.js, Express, JWT, BCrypt.

**Banco de dados:** PostgreSQL (Neon).

**Infraestrutura:** interface e API na Vercel, na mesma origem. Firebase Hosting mantém o redirecionamento do endereço anterior.

## Perfis de acesso

**Usuário (USER):** cria, conclui, filtra e exclui as próprias tarefas. Pode excluir a própria conta.

**Administrador (ADMIN):** acessa o painel administrativo (estatísticas e ativação/desativação de usuários). Sem acesso ao conteúdo das tarefas dos usuários. Credencial não pública.

## Segurança e privacidade

Senhas com hash bcrypt (custo 12). Nenhum segredo de produção é versionado. A configuração é feita por variáveis de ambiente.

Sessão por JWT em cookie HttpOnly/Secure. CORS restrito ao domínio do frontend.

Consultas SQL parametrizadas. Saídas do frontend escapadas.

Sem analytics, rastreamento ou cookies de terceiros (apenas o cookie de sessão).

Termos de Uso e Política de Privacidade disponíveis na aplicação. Exclusão de conta apaga definitivamente usuário e tarefas.

## Executando localmente

Backend:

```bash
cd backend
npm install
JWT_SECRET=um-segredo-forte DATABASE_URL=sua-string-postgres FRONTEND_URL=http://localhost:5500 npm start
```

Frontend: sirva os arquivos estáticos da raiz (por exemplo, com a extensão Live Server na porta 5500) e ajuste a constante `API` em `script.js` se necessário.

## Testes

O CI verifica sintaxe e arquivos essenciais do frontend e executa testes automatizados do backend com PostgreSQL 16. A cobertura inclui regressões de segurança, limitador de autenticação, troca obrigatória de senha, CRUD de tarefas e isolamento entre usuários, além de smoke tests de login, rate limit e CORS. Isso não substitui testes completos de interface em navegador.

## Deploy

**Interface e API (mesma origem):** Vercel. A interface (arquivos da raiz, copiados para `backend/public/` com `node backend/scripts/sync-public.mjs`; o CI confere que as cópias estão iguais) é servida pelo próprio backend (função serverless em `backend/api/index.js` + `backend/vercel.json`, raiz do projeto Vercel = `backend/`). URL: https://taskflow-backend-rosy.vercel.app. Variáveis de ambiente (Production): `DATABASE_URL`, `JWT_SECRET`, `FRONTEND_URL` (origens extras permitidas, opcional). Não definir `NODE_ENV` nem `PORT`, nem `BOOTSTRAP_ENABLED` no serverless.

**Endereço antigo:** Firebase Hosting (projeto `oenzoa-taskflow`, pasta `redirect/`) apenas redireciona (301) para o endereço acima.

**Banco:** PostgreSQL gerenciado no Neon (string de conexão *pooled*, host `-pooler`, adequada ao ambiente serverless).

### Cookies e CSRF

Como a interface e a API ficam na mesma origem, o cookie de sessão é `HttpOnly; Secure; SameSite=Lax` (first-party). Navegadores como o Safari bloqueiam cookies entre domínios diferentes, o que quebrava o login quando a interface ficava em `web.app` e a API em `vercel.app`. A verificação de `Origin`/`Referer` em mutações com cookie continua ativa e aceita a própria origem e as listadas em `FRONTEND_URL`.

## Limitações conhecidas

Sem verificação de e-mail e sem recuperação de senha.

Rate limit de autenticação é persistido no PostgreSQL (tabela `auth_rate_limit`), então o limite vale por banco e não por instância. No ambiente serverless ele não é multiplicado pelo número de instâncias quentes.
Se o limitador ficar indisponível (por exemplo, banco inacessível), as rotas de autenticação falham fechadas: respondem 503 com `Retry-After` em vez de liberar login ou cadastro sem o limite compartilhado.

O título de uma tarefa pode ser editado depois da criação (botão "Editar" na lista, ou `PATCH /api/tasks/:id` com `title`); título vazio ou com mais de 240 caracteres é rejeitado e a data de criação é preservada.

## Autor

Enzo Almeida

## Variáveis de ambiente do backend

Somente nomes e comportamento. Os valores ficam no cofre de senhas e nas variáveis do provedor de hospedagem, nunca no repositório.

| Variável | Uso | Padrão no código |
| --- | --- | --- |
| `DATABASE_URL` | Conexão com o PostgreSQL. | Sem padrão |
| `DATABASE_SSL_MODE` | Modo TLS da conexão com o banco. | `verify` em produção, `disable` fora dela |
| `DATABASE_CA_CERT` | Certificado de CA usado quando o modo é `verify`. | Opcional |
| `JWT_SECRET` | Assinatura das sessões. | Sem padrão |
| `FRONTEND_URL` | Origem permitida da interface. | `http://localhost:5500` |
| `NODE_ENV` | Em `production`, cookies seguros e TLS verificado. | Não definido |
| `PORT` | Porta do servidor. | `10000` |
| `RATE_LIMIT_MAX` | Máximo de tentativas por janela de autenticação. | `10` |
| `RATE_LIMIT_WINDOW_MS` | Duração da janela, em milissegundos. | `60000` |
| `TRUST_PROXY_HOPS` | Quantidade de proxies confiáveis à frente do servidor. | `0` |
| `CRON_SECRET` | Protege a rota de manutenção chamada pelo cron. | Sem padrão |
| `BOOTSTRAP_ENABLED` | Com o valor `true`, cria as contas de demonstração na inicialização. | Desligado |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `USER_EMAIL`, `USER_PASSWORD` | Dados das contas criadas quando `BOOTSTRAP_ENABLED` é `true`. | Sem padrão |

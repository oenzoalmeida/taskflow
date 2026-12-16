# Ensaio isolado do NexoPlan com Brevo

Esta revisão é empilhada sobre a confirmação por clique (#58). Não integra nem
publica os PRs anteriores. O deploy automático deste rascunho está desativado.

1. Confirme que o deploy escolhido pertence ao projeto exclusivo de
   homologação, tem proteção de acesso ativa e não usa domínios de produção.
   Mantenha o cadastro e reenvio pausados até validar todos os itens abaixo.
2. No ambiente **Preview** desse projeto, configure a conexão do banco
   isolado de homologação usando papel restrito àquele banco (sem privilégios
   administrativos). A configuração não executa migrações. Confirme a
   identidade do banco, o esquema necessário e a ausência de dados reais
   antes de iniciar, sem expor a conexão.
3. Ainda em **Preview**, configure `HOMOLOG_EMAIL_MODE=true`,
   `HOMOLOG_EMAIL_RECIPIENT` (uma única caixa já autorizada),
   `MAIL_FROM` verificado, `BREVO_API_KEY` restrita ao e-mail transacional e
   `PUBLIC_APP_URL` e `FRONTEND_URL` com a mesma origem HTTPS do Preview.
   A origem precisa corresponder a `VERCEL_URL` ou `VERCEL_BRANCH_URL` e nunca
   ao site de produção. Não sobrescreva a API oficial do Brevo. Se uma
   configuração obrigatória faltar, o cadastro e o reenvio ficam pausados.
4. Depois de conferir os alvos, libere com `REGISTRATION_PAUSED=false`, só
   em Preview. Não permita acesso público para executar o teste.
   Use uma conta sintética para checar que abrir o link não ativa a conta,
   a entrada ainda é negada antes do clique em Confirmar, funciona depois
   dele e o link não pode ser reutilizado. Não registre o token nem a
   URL completa. Pause novamente ao encerrar o ensaio.

As verificações automatizadas usam remetente e destinatários fictícios, banco
PostgreSQL descartável e um servidor local no lugar do Brevo. Elas não
substituem o ensaio real de entrega para a caixa autorizada.

<template>
  <div class="container-fluid py-4 px-3 px-lg-4">
    <header class="mb-4">
      <h1 class="h3">Externe Paketkanäle</h1>
      <p class="mb-0">
        Installieren Sie ein veröffentlichtes Paket aus einem LuxNix-Kanal und wählen Sie die
        passende Version für eine Untersuchung in LX-Annotate.
      </p>
    </header>

    <section id="study-package-rollout" class="card mb-3" aria-labelledby="study-package-rollout-title">
      <div class="card-body">
        <h2 id="study-package-rollout-title" class="h5">Studienpakete an mehrere Standorte verteilen</h2>
        <p>
          Deklarieren Sie in LuxNix unter
          <code>services.luxnix.lxAnnotateLocal.hub.studyPackageRollout</code>
          den Paketkanal und die exakten Modulversionen pro Studiennetzwerk.
          Prüfen Sie die aufgelöste Konfiguration für jeden Zielhost und führen Sie den Rollout
          über die LuxNix-Bereitstellung aus.
        </p>
        <p>
          Installierte Pakete stehen in der lokalen Terminologie-Auswahl. Kohortenprotokolle
          werden separat als Studien-YAML importiert. Für die Übermittlung erfasster
          Beobachtungen verwenden Sie den Studienledger.
        </p>
        <RouterLink to="/administration">Zur Hub-Administration</RouterLink>
      </div>
    </section>

    <section
      class="card mb-3"
      aria-labelledby="package-channel-source"
    >
      <div class="card-body">
        <h2
          id="package-channel-source"
          class="h5"
        >
          Kanal auf dem Server konfigurieren
        </h2>
        <p>
          Die Serveradministration benötigt vom Herausgeber die Kanal-URL, den Namen des Kanals aus
          <code>channel.json</code> sowie Modulname und Version des gewünschten Pakets. Für
          gegenseitige TLS-Authentifizierung benötigt der Server außerdem die passenden Zertifikate
          und den privaten Clientschlüssel.
        </p>
        <p>
          Speichern Sie die Konfiguration als <code>package-channels.yml</code> auf dem Server.
          Ersetzen Sie im Beispiel den Kanalnamen, die URL und die absoluten Zertifikatspfade durch
          die Angaben Ihrer Installation.
        </p>
        <pre class="channel-example bg-light rounded p-3 mb-0"><code>channels:
  gs-02:
    kind: https
    base_url: https://gs-02.intern:9444
    ca_file: /etc/lx/channels/server-ca.pem
    client_cert_file: /etc/lx/channels/client.pem
    client_key_file: /etc/lx/channels/client-key.pem</code></pre>
      </div>
    </section>

    <section
      class="card mb-3"
      aria-labelledby="package-channel-install"
    >
      <div class="card-body">
        <h2
          id="package-channel-install"
          class="h5"
        >
          Paketversion installieren
        </h2>
        <p>
          Führen Sie den Befehl in der LX-Annotate-Serverumgebung aus. Geben Sie mit
          <code>--registry</code> die <code>registry.json</code> unter dem konfigurierten
          <code>TERMINOLOGY_ROOT</code> der Anwendung an. Damit steht die installierte Version in
          genau dieser LX-Annotate-Instanz zur Verfügung.
        </p>
        <pre
          class="channel-example bg-light rounded p-3"
        ><code>lx-dtypes-kb-registry install-channel \
  --registry /var/lib/lx-annotate/data/terminology/registry.json \
  --sources package-channels.yml --channel gs-02 \
  --module dgvs_reporting --version 0.2.0</code></pre>
        <p class="mb-0">
          Passen Sie Registry-Pfad, Kanal, Modul und Version an Ihre Installation an. Falls
          <code>install-channel</code> fehlt, benötigt die Serverumgebung eine Version von
          <code>lx-dtypes</code>, die den Befehl enthält. Die Installation prüft die Paketdatei und
          registriert die genaue Version.
        </p>
      </div>
    </section>

    <section
      class="card"
      aria-labelledby="package-channel-link"
    >
      <div class="card-body">
        <h2
          id="package-channel-link"
          class="h5"
        >
          Installierte Version mit einer Untersuchung verknüpfen
        </h2>
        <ol class="mb-0 ps-3">
          <li class="mb-2">
            Öffnen Sie
            <RouterLink to="/einstellungen#terminologie">Einstellungen → Terminologie</RouterLink>.
            Klicken Sie auf <strong>Pakete neu laden</strong> und prüfen Sie Modul und Version in
            der Liste.
          </li>
          <li class="mb-2">
            Öffnen Sie <RouterLink to="/reporting">Reporting</RouterLink> und wählen Sie Patient und
            Untersuchungstyp. Wählen Sie die veröffentlichte <strong>Berichtsvorlage</strong> und
            danach unter <strong>Terminologiepaket und Version</strong> das installierte Paket.
          </li>
          <li>
            Klicken Sie auf <strong>Patientenuntersuchung anlegen</strong>. Die Untersuchung bleibt
            mit dieser Paketversion verknüpft, auch wenn später eine andere Version installiert oder
            als Standard gewählt wird.
          </li>
        </ol>
        <p class="mb-0 mt-3">
          Um ein Berichtsvorlagenpaket zusätzlich als aktives Paket der Anwendung festzulegen,
          wählen Sie in den Terminologie-Einstellungen die gewünschte Version und klicken Sie auf
          <strong>Terminologie laden</strong>.
        </p>
      </div>
    </section>
  </div>
</template>

<style scoped>
.channel-example {
  overflow-x: auto;
  color: var(--bs-body-color);
}
</style>

import org.scalatra.{BadRequest,ServiceUnavailable,Forbidden,Ok}
import gitbucket.core.plugin._
import gitbucket.core.controller.{Context,ControllerBase}
import gitbucket.core.service.{RepositoryService,AccountService}
import gitbucket.core.service.SystemSettingsService.SystemSettings
import gitbucket.core.util.{Directory,ReferrerAuthenticator,AdminAuthenticator}
import io.github.gitbucket.solidbase.model.Version
import play.twirl.api.{Html,HtmlFormat}
import java.io.File
import java.util.concurrent.{RejectedExecutionException,TimeoutException}
import javax.servlet.ServletContext
import scala.util.Using
import scala.jdk.CollectionConverters._
import scala.util.control.NonFatal
import ili.Engine

class Plugin extends gitbucket.core.plugin.Plugin {
  override val pluginId = "interlis"
  override val pluginName = "INTERLIS UML Viewer"
  override val description = "Explore INTERLIS models, diagrams and object catalogues."
  override val versions = Seq(new Version("0.1.0"))
  private val engine = new Engine(java.nio.file.Path.of(Directory.GitBucketHome))
  override val controllers = Seq("/*" -> new InterlisController(engine))
  override val renderers = Seq("ili" -> IliRenderer)
  override val assetsMappings = Seq("/interlis" -> "/ili/assets")
  override val systemSettingMenus = Seq((_: Context) => Some(Link("interlis","INTERLIS","admin/interlis")))
  override def shutdown(registry:PluginRegistry,context:ServletContext,settings:SystemSettings):Unit=engine.close()
}

object IliRenderer extends Renderer {
  def esc(s:String):String = HtmlFormat.escape(s).body
  def render(r:RenderRequest):Html = {
    val owner=r.repository.owner
    val name=r.repository.name
    val path=r.filePath.mkString("/")
    val assets=esc(r.context.path+"/plugin-assets/interlis")
    val api=esc(s"${r.context.path}/$owner/$name/interlis")
    val user=esc(r.context.loginAccount.map(_.userName).getOrElse("guest"))
    val fallback=s"""<pre class="prettyprint linenums blob">${esc(r.fileContent)}</pre>"""
    try {
      val repo=Directory.getRepositoryDir(owner,name)
      val rev=Engine.commit(repo,r.branch)
      val source=Engine.source(repo,rev,path)
      Html(s"""<link rel="stylesheet" href="$assets/viewer.css">
      <interlis-viewer data-api="$api" data-assets="$assets" data-rev="$rev" data-path="${esc(path)}" data-user="$user">
      <pre class="prettyprint linenums blob">${esc(source)}</pre></interlis-viewer>
      <script defer src="$assets/viewer.js"></script>""")
    } catch {case NonFatal(_) => Html(fallback)}
  }
}

class InterlisController(engine:Engine) extends ControllerBase with RepositoryService with AccountService
  with ReferrerAuthenticator with AdminAuthenticator {
  private def protect():Unit={
    response.setHeader("Cache-Control","private, no-store")
    response.setHeader("X-Content-Type-Options","nosniff")
  }
  get("/:owner/:repository/interlis/:format")(handleModel())
  post("/:owner/:repository/interlis/:format")(handleModel())
  private def handleModel():Any = referrersOnly { repo =>
    protect()
    val format=params("format")
    val rev=params.getOrElse("rev","")
    val path=params.getOrElse("path","")
    val lang=params.getOrElse("lang","en")
    if(!rev.matches("[0-9a-f]{40}") || !Set("de","en","fr","it")(lang) || !path.toLowerCase.endsWith(".ili")) BadRequest()
    else try {
      val dir=Directory.getRepositoryDir(repo.owner,repo.name)
      if(format=="source") RawData("text/plain; charset=UTF-8",Engine.source(dir,rev,path))
      else if(!Set("diagram","catalog","html","docx","md","puml")(format)) NotFound()
      else {
        val result=engine.analyze(dir,rev,path)
        Option(result.document()).foreach(d => response.setHeader("X-Interlis-Snapshot",d.snapshotId().value()))
        def names(key:String)=params.getOrElse(key,"").split(",").filter(_.nonEmpty).toSet.asJava
        val data=if(format=="puml")result.plant(names("visible"),names("compact"),params.getOrElse("attrs","OWN"),
          params.get("types")!=Some("0"),params.get("imports")==Some("1")).getBytes("UTF-8")
          else if(Set("html","md","docx")(format)) {
            val repository = if(params.get("gitLinks").contains("1"))
              s"${context.baseUrl.stripSuffix("/")}/${repo.owner}/${repo.name}" else ""
            ili.CatalogueExport.render(result,format,lang,rev,path,if(repository.isEmpty) "" else Engine.source(dir,rev,path),repository)
          } else result.output(format,lang)
        if(format=="catalog"||format=="diagram")RawData("application/json; charset=UTF-8",data)
        else {
          response.setHeader("Content-Disposition",s"""attachment; filename="interlis.$format"""")
          RawData("application/octet-stream",data)
        }
      }
    }catch{
      case _:RejectedExecutionException | _:TimeoutException => ServiceUnavailable()
      case _:java.io.FileNotFoundException => NotFound()
      case NonFatal(e) => servletContext.log("INTERLIS analysis failed",e); BadRequest()
    }
  }
  get("/admin/interlis")(adminOnly {
    protect()
    val base=IliRenderer.esc(context.path)
    contentType="text/html;charset=UTF-8"
    val content=Html(s"""<link rel="stylesheet" href="$base/plugin-assets/interlis/viewer.css">
    <interlis-admin data-config="${IliRenderer.esc(engine.settings())}" data-home="$base/admin/plugins"></interlis-admin>
    <script src="$base/plugin-assets/interlis/viewer.js"></script>""")
    gitbucket.core.html.main("INTERLIS")(gitbucket.core.admin.html.menu("interlis")(content)(context))(context)
  })
  post("/admin/interlis")(adminOnly {
    protect()
    if(request.getHeader("X-Interlis-Settings")!="1") Forbidden()
    else try {engine.save(request.body);Ok("OK")} catch {case NonFatal(_) => BadRequest()}
  })
}

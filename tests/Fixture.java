import ili.Models;
import java.nio.file.*;
import java.util.*;

public class Fixture {
  public static void main(String[] args) throws Exception {
    var files = new HashMap<String, String>();
    for (String arg : args) files.put(arg, Files.readString(Path.of(arg)));
    var r = Models.compile(files, args[0], List.of(), () -> false);
    System.out.write(r.output("diagram", "de"));
    if (r.schema() != null) Files.write(Path.of("build/catalog.json"), r.output("catalog", "de"));
  }
}

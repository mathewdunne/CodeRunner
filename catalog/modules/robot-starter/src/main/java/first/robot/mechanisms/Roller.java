package first.robot.mechanisms;

import java.util.function.DoubleSupplier;
import org.littletonrobotics.junction.Logger;
import org.wpilib.command3.Command;
import org.wpilib.command3.Mechanism;

/**
 * An example mechanism: a pretend roller that logs the speed it is told to run at. Only one command
 * can use a mechanism at a time, so two commands can never fight over it.
 */
public class Roller implements Mechanism {
  /** Runs the roller at a speed from -1 to 1, and stops it when the command ends. */
  public Command runAt(DoubleSupplier speed) {
    return run(
            coroutine -> {
              while (true) {
                setSpeed(speed.getAsDouble());
                coroutine.yield(); // Wait for the next loop.
              }
            })
        .whenCanceled(() -> setSpeed(0))
        .named("Run Roller");
  }

  private void setSpeed(double speed) {
    // On a real robot, this is where you would set the motor.
    Logger.recordOutput("RollerSpeed", speed);
  }
}
